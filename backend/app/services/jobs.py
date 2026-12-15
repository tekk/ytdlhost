"""Async download queue manager, live SSE event broadcaster, cancellation & recovery."""

from __future__ import annotations

import asyncio
import json
import logging
import shutil
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from sqlalchemy import select, update

from app.config import get_settings
from app.db import get_session_factory
from app.models import CookieProfile, DownloadJob, MediaItem, MediaTrack
from app.services.cookies import ephemeral_cookie_file, match_cookie_profile_for_url
from app.services.downloader import JobCancelledError, execute_download_job
from app.services.embeddings import build_media_search_text, generate_embedding
from app.services.runtime_settings import (
    get_effective_download_defaults,
    get_effective_embedding_config,
    get_storage_backend,
)

logger = logging.getLogger(__name__)


def serialize_job(job: DownloadJob) -> dict[str, Any]:
    return {
        "id": str(job.id),
        "user_id": str(job.user_id),
        "url": job.url,
        "title": job.title,
        "extractor": job.extractor,
        "thumbnail_url": job.thumbnail_url,
        "mode": job.mode,
        "status": job.status,
        "phase_detail": job.phase_detail,
        "progress": round(float(job.progress or 0.0), 1),
        "speed_bps": job.speed_bps,
        "eta_sec": job.eta_sec,
        "downloaded_bytes": job.downloaded_bytes,
        "total_bytes": job.total_bytes,
        "options": job.options,
        "cookie_profile_id": str(job.cookie_profile_id) if job.cookie_profile_id else None,
        "media_id": str(job.media_id) if job.media_id else None,
        "error_message": job.error_message,
        "created_at": job.created_at.isoformat() if job.created_at else None,
        "started_at": job.started_at.isoformat() if job.started_at else None,
        "completed_at": job.completed_at.isoformat() if job.completed_at else None,
    }


class JobManager:
    def __init__(self) -> None:
        self._queue: asyncio.Queue[uuid.UUID] = asyncio.Queue()
        self._cancel_events: dict[uuid.UUID, threading.Event] = {}
        self._subscribers: dict[uuid.UUID, set[asyncio.Queue[str]]] = {}
        self._workers: list[asyncio.Task] = []
        self._running = False

    async def start(self) -> None:
        if self._running:
            return
        self._running = True

        # Recover orphaned jobs interrupted by container restart
        factory = get_session_factory()
        async with factory() as db:
            active_statuses = ["probing", "downloading", "muxing", "transcoding_abr", "uploading"]
            await db.execute(
                update(DownloadJob)
                .where(DownloadJob.status.in_(active_statuses))
                .values(status="queued", phase_detail="Re-queued after restart", progress=0.0)
            )
            await db.commit()

            res = await db.execute(
                select(DownloadJob.id)
                .where(DownloadJob.status == "queued")
                .order_by(DownloadJob.created_at.asc())
            )
            pending_ids = res.scalars().all()
            defaults = await get_effective_download_defaults(db)
            concurrency = max(1, min(6, int(defaults.get("max_concurrent") or 2)))

        for jid in pending_ids:
            await self._queue.put(jid)

        for idx in range(concurrency):
            self._workers.append(asyncio.create_task(self._worker_loop(idx)))

    async def stop(self) -> None:
        self._running = False
        for ev in self._cancel_events.values():
            ev.set()
        for task in self._workers:
            task.cancel()
        if self._workers:
            await asyncio.gather(*self._workers, return_exceptions=True)
        self._workers.clear()

    async def enqueue(self, job_id: uuid.UUID, user_id: uuid.UUID, payload: dict[str, Any]) -> None:
        self._cancel_events[job_id] = threading.Event()
        await self._broadcast(user_id, {"event": "job_update", "job": payload})
        await self._queue.put(job_id)

    def cancel_job(self, job_id: uuid.UUID) -> None:
        ev = self._cancel_events.get(job_id)
        if ev:
            ev.set()

    def subscribe(self, user_id: uuid.UUID) -> asyncio.Queue[str]:
        q: asyncio.Queue[str] = asyncio.Queue(maxsize=128)
        self._subscribers.setdefault(user_id, set()).add(q)
        return q

    def unsubscribe(self, user_id: uuid.UUID, q: asyncio.Queue[str]) -> None:
        subs = self._subscribers.get(user_id)
        if subs:
            subs.discard(q)
            if not subs:
                self._subscribers.pop(user_id, None)

    async def _broadcast(self, user_id: uuid.UUID, data: dict[str, Any]) -> None:
        subs = self._subscribers.get(user_id)
        if not subs:
            return
        encoded = json.dumps(data)
        for q in list(subs):
            if q.full():
                try:
                    q.get_nowait()
                except asyncio.QueueEmpty:
                    pass
            try:
                q.put_nowait(encoded)
            except asyncio.QueueFull:
                pass

    async def _worker_loop(self, worker_idx: int) -> None:
        while self._running:
            try:
                job_id = await self._queue.get()
            except asyncio.CancelledError:
                break
            try:
                await self._process_job(job_id)
            except Exception as exc:
                logger.exception("Worker %d unhandled error on job %s: %s", worker_idx, job_id, exc)
            finally:
                self._queue.task_done()
                self._cancel_events.pop(job_id, None)

    async def _process_job(self, job_id: uuid.UUID) -> None:
        settings = get_settings()
        factory = get_session_factory()
        cancel_ev = self._cancel_events.setdefault(job_id, threading.Event())

        async with factory() as db:
            job = await db.get(DownloadJob, job_id)
            if not job or job.status == "cancelled":
                return

            user_id = job.user_id
            if cancel_ev.is_set():
                job.status = "cancelled"
                job.phase_detail = "Cancelled"
                await db.commit()
                await self._broadcast(user_id, {"event": "job_update", "job": serialize_job(job)})
                return

            job.status = "probing"
            job.started_at = datetime.now(timezone.utc)
            job.phase_detail = "Initializing extractor"
            await db.commit()
            await self._broadcast(user_id, {"event": "job_update", "job": serialize_job(job)})

            defaults = await get_effective_download_defaults(db)
            storage = await get_storage_backend(db)
            emb_cfg = await get_effective_embedding_config(db)

            # Resolve cookie profile: explicit ID, disabled ("none"), or auto-match by domain
            cookie_profile = None
            explicit_cookie = job.options.get("cookie_profile_id")
            if explicit_cookie == "none":
                cookie_profile = None
            elif explicit_cookie:
                try:
                    cid = uuid.UUID(str(explicit_cookie))
                    cookie_profile = await db.get(CookieProfile, cid)
                    if cookie_profile and cookie_profile.user_id != user_id:
                        cookie_profile = None
                except ValueError:
                    cookie_profile = None
            else:
                res_ck = await db.execute(
                    select(CookieProfile).where(CookieProfile.user_id == user_id)
                )
                cookie_profile = match_cookie_profile_for_url(
                    list(res_ck.scalars().all()), job.url
                )

            if cookie_profile:
                job.cookie_profile_id = cookie_profile.id
                cookie_profile.last_used_at = datetime.now(timezone.utc)
                await db.commit()

            staging_dir = Path(settings.temp_root) / f"job_{job_id}"
            last_flush = 0.0

            def _progress_cb(
                status: str,
                detail: str,
                progress: float,
                speed: int | None,
                eta: int | None,
                downloaded: int | None,
                total: int | None,
            ) -> None:
                nonlocal last_flush
                now_ts = asyncio.get_running_loop().time()
                job.status = status
                job.phase_detail = detail[:250]
                job.progress = progress
                job.speed_bps = speed
                job.eta_sec = eta
                job.downloaded_bytes = downloaded
                job.total_bytes = total

                if now_ts - last_flush >= 0.45 or progress >= 99.0:
                    last_flush = now_ts
                    asyncio.create_task(self._flush_progress(job_id, serialize_job(job), user_id))

            try:
                with ephemeral_cookie_file(
                    cookie_profile.encrypted_payload if cookie_profile else None,
                    settings.encryption_key,
                    Path(settings.temp_root),
                ) as ck_path:
                    artifact = await execute_download_job(
                        url=job.url,
                        mode=job.mode,
                        options=job.options or {},
                        staging_dir=staging_dir,
                        cookie_path=ck_path,
                        proxy_url=str(defaults.get("proxy_url") or ""),
                        user_agent=str(defaults.get("user_agent") or ""),
                        ffmpeg_threads=settings.ffmpeg_threads,
                        cancel_event=cancel_ev,
                        on_progress=_progress_cb,
                    )

                job.status = "uploading"
                job.phase_detail = f"Persisting to {storage.name.upper()} storage"
                job.progress = 94.0
                job.title = artifact.title[:500]
                job.extractor = artifact.extractor[:120]
                await db.commit()
                await self._broadcast(user_id, {"event": "job_update", "job": serialize_job(job)})

                media_id = uuid.uuid4()
                now = datetime.now(timezone.utc)
                rel_dir = f"{now.strftime('%Y/%m')}/{media_id}"
                total_bytes = await storage.import_directory(staging_dir, rel_dir)

                search_text = build_media_search_text(
                    title=artifact.title,
                    uploader=artifact.uploader,
                    channel=artifact.channel,
                    extractor=artifact.extractor,
                    description=artifact.description,
                    tags=artifact.tags,
                )
                embedding = await generate_embedding(
                    search_text,
                    provider=emb_cfg.get("provider", "local"),
                    api_url=emb_cfg.get("api_url", ""),
                    api_key=emb_cfg.get("api_key", ""),
                    model=emb_cfg.get("model", "text-embedding-3-small"),
                )

                media = MediaItem(
                    id=media_id,
                    user_id=user_id,
                    title=artifact.title[:500],
                    description=artifact.description,
                    uploader=artifact.uploader[:250],
                    uploader_url=artifact.uploader_url,
                    channel=artifact.channel[:250],
                    source_url=artifact.source_url,
                    webpage_url=artifact.webpage_url,
                    extractor=artifact.extractor[:120],
                    extractor_key=artifact.extractor_key[:120],
                    provider_badge=artifact.provider_badge[:16],
                    external_id=artifact.external_id[:250],
                    media_type=artifact.media_type,
                    duration_sec=artifact.duration_sec,
                    width=artifact.width,
                    height=artifact.height,
                    fps=artifact.fps,
                    vcodec=artifact.vcodec[:64],
                    acodec=artifact.acodec[:64],
                    total_size_bytes=total_bytes,
                    storage_backend=storage.name,
                    storage_dir=rel_dir,
                    primary_file=artifact.primary_file,
                    download_file=artifact.download_file,
                    abr_master_file=artifact.abr_master_file,
                    thumbnail_file=artifact.thumbnail_file,
                    subtitles=artifact.subtitles,
                    chapters=artifact.chapters,
                    tags=artifact.tags,
                    used_cookie_profile_id=cookie_profile.id if cookie_profile else None,
                    embedding=embedding,
                    search_text=search_text,
                )
                db.add(media)
                await db.flush()

                for tr in artifact.tracks:
                    db.add(
                        MediaTrack(
                            media_id=media.id,
                            track_type=tr["track_type"],
                            label=tr["label"],
                            height=tr.get("height"),
                            width=tr.get("width"),
                            fps=tr.get("fps"),
                            bitrate_kbps=tr.get("bitrate_kbps") or 0,
                            vcodec=tr.get("vcodec") or "",
                            acodec=tr.get("acodec") or "",
                            file_path=tr["file_path"],
                            size_bytes=tr.get("size_bytes") or 0,
                        )
                    )

                job.status = "completed"
                job.phase_detail = "Ready in library"
                job.progress = 100.0
                job.speed_bps = None
                job.eta_sec = 0
                job.media_id = media.id
                job.completed_at = datetime.now(timezone.utc)
                await db.commit()
                await self._broadcast(
                    user_id,
                    {
                        "event": "job_completed",
                        "job": serialize_job(job),
                        "media_id": str(media.id),
                    },
                )
            except JobCancelledError:
                job.status = "cancelled"
                job.phase_detail = "Cancelled by user"
                job.completed_at = datetime.now(timezone.utc)
                await db.commit()
                await self._broadcast(user_id, {"event": "job_update", "job": serialize_job(job)})
            except Exception as exc:
                logger.exception("Job %s failed: %s", job_id, exc)
                job.status = "failed"
                job.phase_detail = "Download failed"
                job.error_message = str(exc)[:1500]
                job.completed_at = datetime.now(timezone.utc)
                await db.commit()
                await self._broadcast(user_id, {"event": "job_update", "job": serialize_job(job)})
            finally:
                shutil.rmtree(staging_dir, ignore_errors=True)

    async def _flush_progress(
        self, job_id: uuid.UUID, serialized: dict[str, Any], user_id: uuid.UUID
    ) -> None:
        try:
            factory = get_session_factory()
            async with factory() as db:
                await db.execute(
                    update(DownloadJob)
                    .where(DownloadJob.id == job_id)
                    .values(
                        status=serialized["status"],
                        phase_detail=serialized["phase_detail"],
                        progress=serialized["progress"],
                        speed_bps=serialized["speed_bps"],
                        eta_sec=serialized["eta_sec"],
                        downloaded_bytes=serialized["downloaded_bytes"],
                        total_bytes=serialized["total_bytes"],
                    )
                )
                await db.commit()
        except Exception:
            pass
        await self._broadcast(user_id, {"event": "job_update", "job": serialized})


job_manager = JobManager()
