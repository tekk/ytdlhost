"""URL probing (yt-dlp format inspector), download job queue, and SSE stream."""

from __future__ import annotations

import asyncio
import json
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db import get_db
from app.dependencies import get_current_user
from app.models import CookieProfile, DownloadJob, User
from app.services.cookies import ephemeral_cookie_file, match_cookie_profile_for_url
from app.services.downloader import probe_url
from app.services.jobs import job_manager, serialize_job
from app.services.runtime_settings import get_effective_download_defaults

router = APIRouter(prefix="/api", tags=["downloads"])


class ProbePayload(BaseModel):
    url: str = Field(min_length=4, max_length=4096)
    cookie_profile_id: str | None = None


class JobItemInput(BaseModel):
    url: str = Field(min_length=4, max_length=4096)
    title: str | None = None
    thumbnail_url: str | None = None


class CreateJobsPayload(BaseModel):
    url: str | None = None
    items: list[JobItemInput] = Field(default_factory=list)
    mode: str = Field(default="abr", pattern="^(abr|single|audio)$")
    format_id: str | None = None
    abr_ladder: list[int] | None = None
    container: str = Field(default="mp4", pattern="^(mp4|mkv|webm)$")
    audio_format: str = Field(default="m4a", pattern="^(m4a|mp3|opus)$")
    embed_subtitles: bool = True
    auto_subtitles: bool = True
    embed_chapters: bool = True
    sponsorblock: bool = False
    keep_flat_mp4: bool = True
    trim_start: str | None = None
    trim_end: str | None = None
    cookie_profile_id: str | None = None
    title: str | None = None
    thumbnail_url: str | None = None


@router.post("/probe")
async def probe_media_url(
    payload: ProbePayload,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    settings = get_settings()
    defaults = await get_effective_download_defaults(db)

    res_ck = await db.execute(
        select(CookieProfile).where(CookieProfile.user_id == user.id)
    )
    profiles = list(res_ck.scalars().all())
    chosen = None
    if payload.cookie_profile_id and payload.cookie_profile_id != "none":
        try:
            cid = uuid.UUID(payload.cookie_profile_id)
            chosen = next((p for p in profiles if p.id == cid), None)
        except ValueError:
            chosen = None
    elif payload.cookie_profile_id != "none":
        chosen = match_cookie_profile_for_url(profiles, payload.url)

    try:
        with ephemeral_cookie_file(
            chosen.encrypted_payload if chosen else None,
            settings.encryption_key,
            Path(settings.temp_root),
        ) as ck_path:
            data = await probe_url(
                payload.url,
                cookie_path=ck_path,
                proxy_url=str(defaults.get("proxy_url") or ""),
                user_agent=str(defaults.get("user_agent") or ""),
            )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Extraction failed: {exc}",
        )

    data["matched_cookie_profile"] = (
        {"id": str(chosen.id), "label": chosen.label, "primary_domain": chosen.primary_domain}
        if chosen
        else None
    )
    return data


@router.get("/jobs")
async def list_jobs(
    status_filter: str | None = Query(default=None, alias="status"),
    limit: int = Query(default=60, ge=1, le=200),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(DownloadJob).where(DownloadJob.user_id == user.id)
    if status_filter:
        stmt = stmt.where(DownloadJob.status == status_filter)
    stmt = stmt.order_by(DownloadJob.created_at.desc()).limit(limit)
    res = await db.execute(stmt)
    return [serialize_job(j) for j in res.scalars().all()]


@router.post("/jobs")
async def create_jobs(
    payload: CreateJobsPayload,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    defaults = await get_effective_download_defaults(db)
    targets: list[JobItemInput] = list(payload.items)
    if payload.url:
        targets.insert(
            0,
            JobItemInput(
                url=payload.url,
                title=payload.title,
                thumbnail_url=payload.thumbnail_url,
            ),
        )
    if not targets:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Provide at least one URL to download",
        )

    options: dict[str, Any] = {
        "format_id": payload.format_id or "",
        "abr_ladder": payload.abr_ladder or defaults.get("abr_ladder", [1080, 720, 480, 360]),
        "container": payload.container,
        "audio_format": payload.audio_format,
        "embed_subtitles": payload.embed_subtitles,
        "auto_subtitles": payload.auto_subtitles,
        "embed_chapters": payload.embed_chapters,
        "sponsorblock": payload.sponsorblock,
        "keep_flat_mp4": payload.keep_flat_mp4,
        "trim_start": payload.trim_start or "",
        "trim_end": payload.trim_end or "",
        "cookie_profile_id": payload.cookie_profile_id,
    }

    created_jobs: list[DownloadJob] = []
    for item in targets[:100]:
        job = DownloadJob(
            user_id=user.id,
            url=item.url.strip(),
            title=(item.title or item.url.strip())[:500],
            extractor="auto",
            thumbnail_url=item.thumbnail_url,
            mode=payload.mode,
            status="queued",
            phase_detail="Queued for worker",
            progress=0.0,
            options=options,
        )
        db.add(job)
        created_jobs.append(job)

    await db.commit()
    out = []
    for job in created_jobs:
        await db.refresh(job)
        serialized = serialize_job(job)
        await job_manager.enqueue(job.id, user.id, serialized)
        out.append(serialized)
    return out


@router.post("/jobs/{job_id}/cancel")
async def cancel_job(
    job_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    job = await db.get(DownloadJob, job_id)
    if not job or job.user_id != user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Job not found")

    if job.status in {"completed", "failed", "cancelled"}:
        return serialize_job(job)

    job_manager.cancel_job(job.id)
    if job.status == "queued":
        job.status = "cancelled"
        job.phase_detail = "Cancelled by user"
        job.completed_at = datetime.now(timezone.utc)
        await db.commit()
        await db.refresh(job)
    return serialize_job(job)


@router.post("/jobs/{job_id}/retry")
async def retry_job(
    job_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    job = await db.get(DownloadJob, job_id)
    if not job or job.user_id != user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Job not found")

    job.status = "queued"
    job.phase_detail = "Re-queued"
    job.progress = 0.0
    job.error_message = None
    job.speed_bps = None
    job.eta_sec = None
    job.completed_at = None
    await db.commit()
    await db.refresh(job)
    serialized = serialize_job(job)
    await job_manager.enqueue(job.id, user.id, serialized)
    return serialized


@router.delete("/jobs/{job_id}")
async def delete_job(
    job_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    job = await db.get(DownloadJob, job_id)
    if not job or job.user_id != user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Job not found")
    job_manager.cancel_job(job.id)
    await db.delete(job)
    await db.commit()
    return {"ok": True}


@router.get("/jobs/events")
async def stream_job_events(user: User = Depends(get_current_user)):
    queue = job_manager.subscribe(user.id)

    async def _event_generator():
        try:
            yield f"data: {json.dumps({'event': 'connected'})}\n\n"
            while True:
                try:
                    msg = await asyncio.wait_for(queue.get(), timeout=15.0)
                    yield f"data: {msg}\n\n"
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
        finally:
            job_manager.unsubscribe(user.id, queue)

    return StreamingResponse(
        _event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
