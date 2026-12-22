"""Private/Public media sharing links with password protection, expiry & ABR streaming."""

from __future__ import annotations

import hashlib
import hmac
import re
import time
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, Header, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.config import get_settings
from app.db import get_db
from app.dependencies import get_current_user
from app.models import MediaItem, ShareLink, User
from app.routers.media import _safe_filename, sanitize_m3u8_codecs, stream_stored_file
from app.security import generate_short_slug, hash_password, verify_password
from app.services.runtime_settings import get_storage_backend

router = APIRouter(tags=["shares"])


def _sign_share_token(slug: str, ttl_seconds: int = 43200) -> str:
    settings = get_settings()
    exp = int(time.time()) + ttl_seconds
    sig = hmac.new(
        settings.secret_key.encode("utf-8"),
        f"share:{slug}:{exp}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    return f"{exp}.{sig}"


def _verify_share_token(slug: str, token: str | None) -> bool:
    if not token or "." not in token:
        return False
    exp_s, sig = token.split(".", 1)
    try:
        exp = int(exp_s)
    except ValueError:
        return False
    if exp < int(time.time()):
        return False
    settings = get_settings()
    expected = hmac.new(
        settings.secret_key.encode("utf-8"),
        f"share:{slug}:{exp}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    return hmac.compare_digest(sig, expected)


def _serialize_share(share: ShareLink, media: MediaItem | None = None) -> dict[str, Any]:
    return {
        "id": str(share.id),
        "media_id": str(share.media_id),
        "slug": share.slug,
        "share_path": f"/s/{share.slug}",
        "title_override": share.title_override,
        "media_title": media.title if media else None,
        "has_password": bool(share.password_hash),
        "allow_download": share.allow_download,
        "expires_at": share.expires_at.isoformat() if share.expires_at else None,
        "max_views": share.max_views,
        "view_count": share.view_count,
        "is_active": share.is_active,
        "created_at": share.created_at.isoformat(),
    }


async def _resolve_active_share(db: AsyncSession, slug: str) -> tuple[ShareLink, MediaItem]:
    res = await db.execute(
        select(ShareLink)
        .options(selectinload(ShareLink.media).selectinload(MediaItem.tracks))
        .where(ShareLink.slug == slug)
    )
    share = res.scalar_one_or_none()
    if not share or not share.is_active or not share.media:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Share link not found")
    now = datetime.now(timezone.utc)
    if share.expires_at and share.expires_at <= now:
        raise HTTPException(status_code=status.HTTP_410_GONE, detail="Share link has expired")
    if share.max_views is not None and share.view_count >= share.max_views:
        raise HTTPException(status_code=status.HTTP_410_GONE, detail="Share view limit reached")
    return share, share.media


class CreateSharePayload(BaseModel):
    media_id: uuid.UUID
    custom_slug: str | None = Field(default=None, max_length=64)
    title_override: str | None = Field(default=None, max_length=256)
    password: str | None = Field(default=None, max_length=128)
    allow_download: bool = True
    expires_in_hours: int | None = Field(default=None, ge=1, le=87600)
    max_views: int | None = Field(default=None, ge=1, le=1_000_000)


class UnlockSharePayload(BaseModel):
    password: str


@router.get("/api/shares")
async def list_shares(
    media_id: uuid.UUID | None = Query(default=None),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(ShareLink).options(selectinload(ShareLink.media))
    if media_id:
        stmt = stmt.where(ShareLink.media_id == media_id)
        if not user.is_admin:
            stmt = stmt.where(ShareLink.user_id == user.id)
    else:
        stmt = stmt.where(ShareLink.user_id == user.id)
    stmt = stmt.order_by(ShareLink.created_at.desc())
    res = await db.execute(stmt)
    return [_serialize_share(s, s.media) for s in res.scalars().all()]


@router.post("/api/shares")
async def create_share(
    payload: CreateSharePayload,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    media = await db.get(MediaItem, payload.media_id)
    if not media or (media.user_id != user.id and not user.is_admin):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Media not found")

    slug = (payload.custom_slug or "").strip().lower()
    if slug:
        if not all(c.isalnum() or c in "-_" for c in slug):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Slug may contain letters, numbers, hyphens, and underscores",
            )
        exists = await db.execute(select(ShareLink).where(ShareLink.slug == slug))
        if exists.scalar_one_or_none():
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Custom share slug is already in use",
            )
    else:
        slug = generate_short_slug(10)

    expires_at = (
        datetime.now(timezone.utc) + timedelta(hours=payload.expires_in_hours)
        if payload.expires_in_hours
        else None
    )
    share = ShareLink(
        user_id=user.id,
        media_id=media.id,
        slug=slug,
        title_override=payload.title_override.strip() if payload.title_override else None,
        password_hash=hash_password(payload.password) if payload.password else None,
        allow_download=payload.allow_download,
        expires_at=expires_at,
        max_views=payload.max_views,
        is_active=True,
    )
    db.add(share)
    await db.commit()
    await db.refresh(share)
    return _serialize_share(share, media)


@router.delete("/api/shares/{share_id}")
async def delete_share(
    share_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    share = await db.get(ShareLink, share_id)
    if not share or (share.user_id != user.id and not user.is_admin):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Share not found")
    await db.delete(share)
    await db.commit()
    return {"ok": True}


def _public_media_payload(share: ShareLink, media: MediaItem, access_token: str | None) -> dict[str, Any]:
    q = f"?st={access_token}" if access_token else ""
    sep = "&" if q else "?"
    return {
        "slug": share.slug,
        "title": share.title_override or media.title,
        "description": media.description,
        "uploader": media.uploader or media.channel,
        "provider_badge": media.provider_badge,
        "media_type": media.media_type,
        "duration_sec": media.duration_sec,
        "width": media.width,
        "height": media.height,
        "allow_download": share.allow_download,
        "has_abr": bool(media.abr_master_file),
        "stream_url": f"/api/public/shares/{share.slug}/stream{q}",
        "abr_url": f"/api/public/shares/{share.slug}/abr/master.m3u8{q}"
        if media.abr_master_file
        else None,
        "download_url": f"/api/public/shares/{share.slug}/stream{q}{sep}download=1"
        if share.allow_download and media.download_file
        else None,
        "thumbnail_url": f"/api/public/shares/{share.slug}/thumbnail{q}"
        if media.thumbnail_file
        else None,
        "subtitles": [
            {
                "lang": s["lang"],
                "label": s.get("label", s["lang"]),
                "auto": bool(s.get("auto", False)),
                "url": f"/api/public/shares/{share.slug}/subtitles/{Path(s['file']).name}{q}",
            }
            for s in (media.subtitles or [])
        ],
        "chapters": media.chapters or [],
        "tracks": [
            {
                "label": t.label,
                "height": t.height,
                "width": t.width,
                "fps": t.fps,
                "bitrate_kbps": t.bitrate_kbps,
                "track_type": t.track_type,
            }
            for t in (media.tracks or [])
        ],
    }


@router.get("/api/public/shares/{slug}")
async def get_public_share(
    slug: str,
    st: str | None = Query(default=None),
    db: AsyncSession = Depends(get_db),
):
    share, media = await _resolve_active_share(db, slug)
    if share.password_hash and not _verify_share_token(slug, st):
        return {
            "slug": share.slug,
            "locked": True,
            "title": share.title_override or media.title,
            "provider_badge": media.provider_badge,
        }

    share.view_count += 1
    await db.commit()
    return {
        "locked": False,
        **_public_media_payload(share, media, st),
    }


@router.post("/api/public/shares/{slug}/unlock")
async def unlock_public_share(
    slug: str,
    payload: UnlockSharePayload,
    db: AsyncSession = Depends(get_db),
):
    share, media = await _resolve_active_share(db, slug)
    if share.password_hash and not verify_password(payload.password, share.password_hash):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid password")
    token = _sign_share_token(slug)
    share.view_count += 1
    await db.commit()
    return {
        "locked": False,
        "token": token,
        **_public_media_payload(share, media, token),
    }


def _assert_share_access(share: ShareLink, slug: str, st: str | None) -> None:
    if share.password_hash and not _verify_share_token(slug, st):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Password required")


@router.get("/api/public/shares/{slug}/thumbnail")
async def public_share_thumbnail(
    slug: str,
    st: str | None = Query(default=None),
    db: AsyncSession = Depends(get_db),
):
    share, media = await _resolve_active_share(db, slug)
    _assert_share_access(share, slug, st)
    if not media.thumbnail_file:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Thumbnail not found")
    storage = await get_storage_backend(db)
    return await stream_stored_file(
        storage, f"{media.storage_dir}/{media.thumbnail_file}", None, cache_seconds=3600
    )


@router.get("/api/public/shares/{slug}/subtitles/{sub_file:path}")
async def public_share_subtitle(
    slug: str,
    sub_file: str,
    st: str | None = Query(default=None),
    db: AsyncSession = Depends(get_db),
):
    if ".." in sub_file:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid path")
    share, media = await _resolve_active_share(db, slug)
    _assert_share_access(share, slug, st)
    storage = await get_storage_backend(db)
    return await stream_stored_file(
        storage, f"{media.storage_dir}/subs/{sub_file.lstrip('/')}", None
    )


@router.get("/api/public/shares/{slug}/stream")
async def public_share_stream(
    slug: str,
    download: bool = Query(default=False),
    st: str | None = Query(default=None),
    range_header: str | None = Header(default=None, alias="Range"),
    db: AsyncSession = Depends(get_db),
):
    share, media = await _resolve_active_share(db, slug)
    _assert_share_access(share, slug, st)
    if download and not share.allow_download:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Downloads are disabled for this share",
        )
    target_rel = media.download_file or media.primary_file
    storage = await get_storage_backend(db)
    dl_name = (
        _safe_filename(share.title_override or media.title, Path(target_rel).suffix)
        if download
        else None
    )
    return await stream_stored_file(
        storage,
        f"{media.storage_dir}/{target_rel}",
        range_header,
        download_filename=dl_name,
    )


@router.get("/api/public/shares/{slug}/abr/{asset_path:path}")
async def public_share_abr(
    slug: str,
    asset_path: str,
    st: str | None = Query(default=None),
    range_header: str | None = Header(default=None, alias="Range"),
    db: AsyncSession = Depends(get_db),
):
    if ".." in asset_path or asset_path.startswith("/"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid HLS path")
    share, media = await _resolve_active_share(db, slug)
    _assert_share_access(share, slug, st)
    if not media.abr_master_file:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="ABR unavailable")

    storage = await get_storage_backend(db)
    # Propagate share token onto ALL relative playlist & init segment URIs if password-protected
    if st and asset_path.endswith(".m3u8"):
        raw_bytes = sanitize_m3u8_codecs(
            await storage.read_bytes(f"{media.storage_dir}/abr/{asset_path}")
        )
        raw = raw_bytes.decode("utf-8")

        def _append_st(uri: str) -> str:
            sep = "&" if "?" in uri else "?"
            return f"{uri}{sep}st={st}"

        lines = []
        for line in raw.splitlines():
            if line and not line.startswith("#"):
                lines.append(_append_st(line))
            elif 'URI="' in line:
                lines.append(
                    re.sub(
                        r'URI="([^"]+)"',
                        lambda m: f'URI="{_append_st(m.group(1))}"',
                        line,
                    )
                )
            else:
                lines.append(line)
        return await _m3u8_text_response("\n".join(lines) + "\n")

    return await stream_stored_file(
        storage,
        f"{media.storage_dir}/abr/{asset_path}",
        range_header,
        cache_seconds=3600 if asset_path.endswith((".m4s", ".mp4")) else 60,
    )


async def _m3u8_text_response(text: str):
    from fastapi import Response

    return Response(
        content=text.encode("utf-8"),
        media_type="application/vnd.apple.mpegurl",
        headers={"Cache-Control": "private, max-age=60"},
    )
