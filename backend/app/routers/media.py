"""Media library, pgvector semantic + trigram search, byte-range streaming & HLS serving."""

from __future__ import annotations

import re
import shutil
import tempfile
import uuid
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Response, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.config import get_settings
from app.db import get_db
from app.dependencies import get_current_user
from app.models import MediaItem, MediaTrack, PlaylistItem, User
from app.services.downloader import extract_embedded_subtitles_to_vtt
from app.services.embeddings import build_media_search_text, generate_embedding
from app.services.runtime_settings import (
    get_effective_embedding_config,
    get_storage_backend,
)
from app.services.storage import LocalNFSStorage, StorageBackend, parse_byte_range

router = APIRouter(prefix="/api/media", tags=["media"])


def _safe_filename(title: str, ext: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9._ -]+", "_", title or "media").strip(" ._")
    if not cleaned:
        cleaned = "media"
    return f"{cleaned[:100]}{ext}"


def _can_access_media(item: MediaItem | None, user: User) -> bool:
    return bool(item and (item.user_id == user.id or user.is_admin))


def serialize_media(
    item: MediaItem,
    include_tracks: bool = False,
    viewer_user_id: uuid.UUID | None = None,
) -> dict[str, Any]:
    owner_obj = item.__dict__.get("owner")
    data = {
        "id": str(item.id),
        "owner_id": str(item.user_id),
        "owner_username": owner_obj.username if owner_obj else None,
        "owner_display_name": owner_obj.display_name if owner_obj else None,
        "is_own": (item.user_id == viewer_user_id) if viewer_user_id else True,
        "title": item.title,
        "description": item.description,
        "uploader": item.uploader,
        "uploader_url": item.uploader_url,
        "channel": item.channel,
        "source_url": item.source_url,
        "webpage_url": item.webpage_url,
        "extractor": item.extractor,
        "extractor_key": item.extractor_key,
        "provider_badge": item.provider_badge,
        "external_id": item.external_id,
        "media_type": item.media_type,
        "duration_sec": item.duration_sec,
        "width": item.width,
        "height": item.height,
        "fps": item.fps,
        "vcodec": item.vcodec,
        "acodec": item.acodec,
        "total_size_bytes": item.total_size_bytes,
        "storage_backend": item.storage_backend,
        "has_abr": bool(item.abr_master_file),
        "has_download_file": bool(item.download_file),
        "has_thumbnail": bool(item.thumbnail_file),
        "subtitles": item.subtitles or [],
        "chapters": item.chapters or [],
        "tags": item.tags or [],
        "used_cookie_profile_id": str(item.used_cookie_profile_id)
        if item.used_cookie_profile_id
        else None,
        "is_favorite": item.is_favorite,
        "view_count": item.view_count,
        "stream_url": f"/api/media/{item.id}/stream",
        "abr_url": f"/api/media/{item.id}/abr/master.m3u8" if item.abr_master_file else None,
        "download_url": f"/api/media/{item.id}/stream?download=1"
        if item.download_file
        else None,
        "thumbnail_url": f"/api/media/{item.id}/thumbnail" if item.thumbnail_file else None,
        "created_at": item.created_at.isoformat(),
        "updated_at": item.updated_at.isoformat(),
    }
    if include_tracks:
        data["tracks"] = [
            {
                "id": str(t.id),
                "track_type": t.track_type,
                "label": t.label,
                "height": t.height,
                "width": t.width,
                "fps": t.fps,
                "bitrate_kbps": t.bitrate_kbps,
                "vcodec": t.vcodec,
                "acodec": t.acodec,
                "file_path": t.file_path,
                "size_bytes": t.size_bytes,
            }
            for t in sorted(
                item.tracks or [],
                key=lambda x: (x.height or 0, x.bitrate_kbps or 0),
                reverse=True,
            )
        ]
    return data


def sanitize_m3u8_codecs(raw: bytes) -> bytes:
    """Repair legacy negative H.264 level strings like avc1.6400-63 -> avc1.640028."""
    return re.sub(
        rb"avc1\.([0-9a-fA-F]{4})-[0-9a-fA-F]+",
        rb"avc1.\g<1>28",
        raw,
    )


async def stream_stored_file(
    storage: StorageBackend,
    rel_path: str,
    range_header: str | None,
    download_filename: str | None = None,
    cache_seconds: int = 3600,
) -> Response:
    meta = await storage.stat_file(rel_path)
    if not meta:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Media asset not found")

    headers = {
        "Accept-Ranges": "bytes",
        "Cache-Control": f"private, max-age={cache_seconds}",
    }
    if download_filename:
        headers["Content-Disposition"] = f'attachment; filename="{download_filename}"'

    # Playlists (.m3u8) and subtitles (.vtt) should return directly with exact content-type
    suffix = Path(rel_path).suffix.lower()
    if suffix in {".m3u8", ".vtt", ".srt"} and not range_header:
        raw = await storage.read_bytes(rel_path)
        if suffix == ".m3u8":
            raw = sanitize_m3u8_codecs(raw)
        headers["Content-Length"] = str(len(raw))
        return Response(content=raw, media_type=meta.content_type, headers=headers)

    byte_range = parse_byte_range(range_header, meta.size_bytes)
    if byte_range:
        start, end = byte_range
        content_len = end - start + 1
        headers["Content-Range"] = f"bytes {start}-{end}/{meta.size_bytes}"
        headers["Content-Length"] = str(content_len)
        stream_iter = await storage.open_range_stream(rel_path, start, end)
        return StreamingResponse(
            stream_iter,
            status_code=status.HTTP_206_PARTIAL_CONTENT,
            media_type=meta.content_type,
            headers=headers,
        )

    if meta.size_bytes == 0:
        return Response(content=b"", media_type=meta.content_type, headers=headers)

    headers["Content-Length"] = str(meta.size_bytes)
    stream_iter = await storage.open_range_stream(rel_path, 0, meta.size_bytes - 1)
    return StreamingResponse(
        stream_iter,
        status_code=status.HTTP_200_OK,
        media_type=meta.content_type,
        headers=headers,
    )


class MediaUpdatePayload(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=500)
    description: str | None = None
    tags: list[str] | None = None
    is_favorite: bool | None = None


@router.get("")
async def list_media(
    q: str = Query(default=""),
    provider: str | None = Query(default=None),
    media_type: str | None = Query(default=None),
    favorite: bool | None = Query(default=None),
    playlist_id: uuid.UUID | None = Query(default=None),
    scope: str = Query(default="own", pattern="^(own|others|all)$"),
    owner_id: uuid.UUID | None = Query(default=None),
    sort: str = Query(default="newest"),
    limit: int = Query(default=48, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if (scope != "own" or owner_id is not None) and not user.is_admin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrator access required",
        )

    stmt = select(MediaItem).options(
        selectinload(MediaItem.tracks),
        selectinload(MediaItem.owner),
    )

    if scope == "own":
        scope_cond = MediaItem.user_id == user.id
    elif scope == "others":
        scope_cond = (
            (MediaItem.user_id == owner_id)
            if owner_id is not None
            else (MediaItem.user_id != user.id)
        )
    else:  # all
        scope_cond = (
            (MediaItem.user_id == owner_id) if owner_id is not None else None
        )

    if scope_cond is not None:
        stmt = stmt.where(scope_cond)

    if provider:
        stmt = stmt.where(MediaItem.provider_badge == provider.upper())
    if media_type:
        stmt = stmt.where(MediaItem.media_type == media_type)
    if favorite is not None:
        stmt = stmt.where(MediaItem.is_favorite.is_(favorite))
    if playlist_id is not None:
        stmt = stmt.join(PlaylistItem, PlaylistItem.media_id == MediaItem.id).where(
            PlaylistItem.playlist_id == playlist_id
        )

    query_text = q.strip()
    if query_text:
        emb_cfg = await get_effective_embedding_config(db)
        q_vec = await generate_embedding(
            query_text,
            provider=emb_cfg.get("provider", "local"),
            api_url=emb_cfg.get("api_url", ""),
            api_key=emb_cfg.get("api_key", ""),
            model=emb_cfg.get("model", "text-embedding-3-small"),
        )
        like_pat = f"%{query_text}%"
        semantic_dist = MediaItem.embedding.cosine_distance(q_vec)
        stmt = stmt.where(
            or_(
                MediaItem.search_text.ilike(like_pat),
                func.similarity(MediaItem.search_text, query_text) > 0.12,
                semantic_dist < 0.72,
            )
        )
        if sort in {"relevance", "newest"}:
            stmt = stmt.order_by(semantic_dist.asc(), MediaItem.created_at.desc())
    else:
        if sort == "oldest":
            stmt = stmt.order_by(MediaItem.created_at.asc())
        elif sort == "largest":
            stmt = stmt.order_by(MediaItem.total_size_bytes.desc())
        elif sort == "duration":
            stmt = stmt.order_by(MediaItem.duration_sec.desc())
        else:
            stmt = stmt.order_by(MediaItem.created_at.desc())

    res = await db.execute(stmt.offset(offset).limit(limit))
    items = res.scalars().unique().all()

    # Collect provider facet counts for clean UI filter chips within current scope
    facet_stmt = select(MediaItem.provider_badge, func.count(MediaItem.id))
    if scope_cond is not None:
        facet_stmt = facet_stmt.where(scope_cond)
    facet_res = await db.execute(facet_stmt.group_by(MediaItem.provider_badge))
    providers = [{"badge": row[0], "count": row[1]} for row in facet_res.all()]

    owners: list[dict[str, Any]] = []
    other_users_total = 0
    if user.is_admin:
        owners_res = await db.execute(
            select(User.id, User.username, User.display_name, func.count(MediaItem.id))
            .join(MediaItem, MediaItem.user_id == User.id)
            .where(MediaItem.user_id != user.id)
            .group_by(User.id, User.username, User.display_name)
            .order_by(func.count(MediaItem.id).desc(), User.username.asc())
        )
        for uid, uname, dname, cnt in owners_res.all():
            owners.append(
                {
                    "id": str(uid),
                    "username": uname,
                    "display_name": dname,
                    "count": cnt,
                }
            )
            other_users_total += cnt

    return {
        "items": [serialize_media(m, include_tracks=True, viewer_user_id=user.id) for m in items],
        "providers": providers,
        "owners": owners,
        "other_users_total": other_users_total,
    }


@router.get("/{media_id}")
async def get_media_detail(
    media_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(
        select(MediaItem)
        .options(selectinload(MediaItem.tracks), selectinload(MediaItem.owner))
        .where(MediaItem.id == media_id)
    )
    item = res.scalar_one_or_none()
    if not _can_access_media(item, user):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Media item not found")
    return serialize_media(item, include_tracks=True, viewer_user_id=user.id)


@router.patch("/{media_id}")
async def update_media(
    media_id: uuid.UUID,
    payload: MediaUpdatePayload,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(
        select(MediaItem)
        .options(selectinload(MediaItem.tracks), selectinload(MediaItem.owner))
        .where(MediaItem.id == media_id)
    )
    item = res.scalar_one_or_none()
    if not _can_access_media(item, user):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Media item not found")

    reembed = False
    if payload.title is not None:
        item.title = payload.title.strip()
        reembed = True
    if payload.description is not None:
        item.description = payload.description
        reembed = True
    if payload.tags is not None:
        item.tags = [t.strip() for t in payload.tags if t.strip()][:30]
        reembed = True
    if payload.is_favorite is not None:
        item.is_favorite = payload.is_favorite

    if reembed:
        emb_cfg = await get_effective_embedding_config(db)
        item.search_text = build_media_search_text(
            title=item.title,
            uploader=item.uploader,
            channel=item.channel,
            extractor=item.extractor,
            description=item.description,
            tags=item.tags,
        )
        item.embedding = await generate_embedding(
            item.search_text,
            provider=emb_cfg.get("provider", "local"),
            api_url=emb_cfg.get("api_url", ""),
            api_key=emb_cfg.get("api_key", ""),
            model=emb_cfg.get("model", "text-embedding-3-small"),
        )

    await db.commit()
    await db.refresh(item, attribute_names=["updated_at", "is_favorite", "title", "description", "tags"])
    return serialize_media(item, include_tracks=True, viewer_user_id=user.id)


@router.delete("/{media_id}")
async def delete_media(
    media_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    item = await db.get(MediaItem, media_id)
    if not _can_access_media(item, user):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Media item not found")

    storage = await get_storage_backend(db)
    try:
        await storage.delete_directory(item.storage_dir)
    except Exception:
        pass
    await db.delete(item)
    await db.commit()
    return {"ok": True}


@router.get("/{media_id}/thumbnail")
async def get_media_thumbnail(
    media_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    item = await db.get(MediaItem, media_id)
    if not _can_access_media(item, user) or not item.thumbnail_file:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Thumbnail not found")
    storage = await get_storage_backend(db)
    return await stream_stored_file(
        storage,
        f"{item.storage_dir}/{item.thumbnail_file}",
        None,
        cache_seconds=86400,
    )


@router.get("/{media_id}/subtitles/{sub_file:path}")
async def get_media_subtitle(
    media_id: uuid.UUID,
    sub_file: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if ".." in sub_file:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid path")
    item = await db.get(MediaItem, media_id)
    if not _can_access_media(item, user):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Media not found")
    storage = await get_storage_backend(db)
    rel = f"{item.storage_dir}/subs/{sub_file.lstrip('/')}"
    return await stream_stored_file(storage, rel, None)


@router.post("/{media_id}/subtitles/sync")
async def sync_embedded_media_subtitles(
    media_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Inspect container subtitle streams embedded inside the video file and expose them as WebVTT."""
    item = await db.get(MediaItem, media_id)
    if not _can_access_media(item, user):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Media not found")

    target_rel = item.download_file or item.primary_file
    if not target_rel or target_rel.endswith(".m3u8"):
        return {"subtitles": item.subtitles or []}

    storage = await get_storage_backend(db)
    settings = get_settings()
    temp_root = Path(settings.temp_root)
    temp_root.mkdir(parents=True, exist_ok=True)
    tmp_dir = Path(tempfile.mkdtemp(prefix="subsync_", dir=str(temp_root)))
    try:
        video_path: Path | None = None
        if isinstance(storage, LocalNFSStorage):
            candidate = storage.media_root / item.storage_dir / target_rel
            if candidate.is_file():
                video_path = candidate
        else:
            rel_key = f"{item.storage_dir}/{target_rel}"
            meta = await storage.stat_file(rel_key)
            if meta and meta.size_bytes > 0:
                dl_tmp = tmp_dir / Path(target_rel).name
                stream_iter = await storage.open_range_stream(rel_key, 0, meta.size_bytes - 1)
                with dl_tmp.open("wb") as fh:
                    async for chunk in stream_iter:
                        fh.write(chunk)
                video_path = dl_tmp

        if not video_path or not video_path.is_file():
            return {"subtitles": item.subtitles or []}

        existing = list(item.subtitles or [])
        updated = await extract_embedded_subtitles_to_vtt(
            video_path,
            tmp_dir,
            existing,
            threads=settings.ffmpeg_threads,
        )
        if len(updated) > len(existing) and (tmp_dir / "subs").is_dir():
            await storage.import_directory(tmp_dir / "subs", f"{item.storage_dir}/subs")
            item.subtitles = updated
            await db.commit()
            await db.refresh(item, attribute_names=["subtitles", "updated_at"])
        return {"subtitles": item.subtitles or []}
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


@router.get("/{media_id}/stream")
async def stream_media(
    media_id: uuid.UUID,
    download: bool = Query(default=False),
    range_header: str | None = Header(default=None, alias="Range"),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    item = await db.get(MediaItem, media_id)
    if not _can_access_media(item, user):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Media item not found")

    target_rel = item.download_file or item.primary_file
    if target_rel.endswith(".m3u8") and download:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No flat file recorded for this ABR-only item",
        )

    storage = await get_storage_backend(db)
    dl_name = _safe_filename(item.title, Path(target_rel).suffix) if download else None
    return await stream_stored_file(
        storage,
        f"{item.storage_dir}/{target_rel}",
        range_header,
        download_filename=dl_name,
    )


@router.get("/{media_id}/abr/{asset_path:path}")
async def stream_media_abr(
    media_id: uuid.UUID,
    asset_path: str,
    range_header: str | None = Header(default=None, alias="Range"),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if ".." in asset_path or asset_path.startswith("/"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid HLS path")
    item = await db.get(MediaItem, media_id)
    if not _can_access_media(item, user) or not item.abr_master_file:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="ABR package not found")

    storage = await get_storage_backend(db)
    return await stream_stored_file(
        storage,
        f"{item.storage_dir}/abr/{asset_path}",
        range_header,
        cache_seconds=86400 if asset_path.endswith((".m4s", ".mp4")) else 60,
    )
