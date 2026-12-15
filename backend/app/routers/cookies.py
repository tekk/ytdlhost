"""Encrypted Cookie Vault & Android Cookie Import endpoints."""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db import get_db
from app.dependencies import get_current_user
from app.models import CookieProfile, User
from app.security import encrypt_secret
from app.services.cookies import parse_and_normalize_cookies

router = APIRouter(prefix="/api/cookies", tags=["cookies"])


def _cookie_health(earliest_expiry: datetime | None, latest_expiry: datetime | None) -> str:
    now = datetime.now(timezone.utc)
    if latest_expiry is not None and latest_expiry <= now:
        return "expired"
    if earliest_expiry is not None and earliest_expiry <= now + timedelta(days=7):
        return "expiring_soon"
    if earliest_expiry is None and latest_expiry is None:
        return "session"
    return "valid"


def _serialize_profile(p: CookieProfile) -> dict:
    return {
        "id": str(p.id),
        "label": p.label,
        "primary_domain": p.primary_domain,
        "domains": p.domains,
        "cookie_count": p.cookie_count,
        "cookie_names_preview": p.cookie_names_preview,
        "earliest_expiry": p.earliest_expiry.isoformat() if p.earliest_expiry else None,
        "latest_expiry": p.latest_expiry.isoformat() if p.latest_expiry else None,
        "health": _cookie_health(p.earliest_expiry, p.latest_expiry),
        "has_auth_cookies": p.has_auth_cookies,
        "source": p.source,
        "last_used_at": p.last_used_at.isoformat() if p.last_used_at else None,
        "created_at": p.created_at.isoformat(),
        "updated_at": p.updated_at.isoformat(),
    }


class CookiePreviewPayload(BaseModel):
    raw_content: str = Field(min_length=1, max_length=2_000_000)
    fallback_domain: str | None = None


class CookieCreatePayload(BaseModel):
    label: str = Field(default="", max_length=128)
    raw_content: str = Field(min_length=1, max_length=2_000_000)
    fallback_domain: str | None = None
    source: str = Field(default="paste", max_length=32)


class CookiePushPayload(BaseModel):
    label: str | None = None
    raw_content: str = Field(min_length=1, max_length=2_000_000)
    domain: str | None = None
    url: str | None = None
    source: str = "api_push"


@router.get("")
async def list_cookies(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(
        select(CookieProfile)
        .where(CookieProfile.user_id == user.id)
        .order_by(CookieProfile.updated_at.desc())
    )
    return [_serialize_profile(p) for p in res.scalars().all()]


@router.post("/preview")
async def preview_cookies(
    payload: CookiePreviewPayload,
    user: User = Depends(get_current_user),
):
    try:
        bundle = parse_and_normalize_cookies(
            payload.raw_content, fallback_domain=payload.fallback_domain
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc))
    return {
        "primary_domain": bundle.primary_domain,
        "domains": bundle.domains,
        "cookie_count": bundle.cookie_count,
        "cookie_names_preview": bundle.cookie_names_preview,
        "earliest_expiry": bundle.earliest_expiry.isoformat() if bundle.earliest_expiry else None,
        "latest_expiry": bundle.latest_expiry.isoformat() if bundle.latest_expiry else None,
        "health": _cookie_health(bundle.earliest_expiry, bundle.latest_expiry),
        "has_auth_cookies": bundle.has_auth_cookies,
    }


@router.post("")
async def create_cookie_profile(
    payload: CookieCreatePayload,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    settings = get_settings()
    try:
        bundle = parse_and_normalize_cookies(
            payload.raw_content, fallback_domain=payload.fallback_domain
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc))

    label = payload.label.strip() or f"{bundle.primary_domain} cookies"
    encrypted = encrypt_secret(bundle.netscape_text, settings.encryption_key)
    profile = CookieProfile(
        user_id=user.id,
        label=label,
        primary_domain=bundle.primary_domain,
        domains=bundle.domains,
        encrypted_payload=encrypted,
        cookie_count=bundle.cookie_count,
        cookie_names_preview=bundle.cookie_names_preview,
        earliest_expiry=bundle.earliest_expiry,
        latest_expiry=bundle.latest_expiry,
        has_auth_cookies=bundle.has_auth_cookies,
        source=payload.source[:32],
    )
    db.add(profile)
    await db.commit()
    await db.refresh(profile)
    return _serialize_profile(profile)


@router.post("/upload")
async def upload_cookie_file(
    file: UploadFile = File(...),
    label: str = Form(default=""),
    fallback_domain: str = Form(default=""),
    source: str = Form(default="file_upload"),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    raw_bytes = await file.read(2_000_000)
    try:
        text = raw_bytes.decode("utf-8")
    except UnicodeDecodeError:
        text = raw_bytes.decode("latin-1")

    settings = get_settings()
    try:
        bundle = parse_and_normalize_cookies(
            text, fallback_domain=fallback_domain or None
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc))

    resolved_label = label.strip() or f"{bundle.primary_domain} ({file.filename or 'import'})"
    encrypted = encrypt_secret(bundle.netscape_text, settings.encryption_key)
    profile = CookieProfile(
        user_id=user.id,
        label=resolved_label[:128],
        primary_domain=bundle.primary_domain,
        domains=bundle.domains,
        encrypted_payload=encrypted,
        cookie_count=bundle.cookie_count,
        cookie_names_preview=bundle.cookie_names_preview,
        earliest_expiry=bundle.earliest_expiry,
        latest_expiry=bundle.latest_expiry,
        has_auth_cookies=bundle.has_auth_cookies,
        source=source[:32],
    )
    db.add(profile)
    await db.commit()
    await db.refresh(profile)
    return _serialize_profile(profile)


@router.post("/push")
async def push_cookies(
    payload: CookiePushPayload,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Idempotent Android companion/Tasker/bookmarklet cookie push (upserts by domain + label)."""
    from urllib.parse import urlparse

    fallback = payload.domain
    if not fallback and payload.url:
        fallback = urlparse(payload.url).netloc

    settings = get_settings()
    try:
        bundle = parse_and_normalize_cookies(payload.raw_content, fallback_domain=fallback)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc))

    label = (payload.label or f"{bundle.primary_domain} synced").strip()[:128]
    encrypted = encrypt_secret(bundle.netscape_text, settings.encryption_key)

    res = await db.execute(
        select(CookieProfile).where(
            CookieProfile.user_id == user.id,
            CookieProfile.primary_domain == bundle.primary_domain,
            CookieProfile.label == label,
        )
    )
    existing = res.scalar_one_or_none()
    if existing:
        existing.domains = bundle.domains
        existing.encrypted_payload = encrypted
        existing.cookie_count = bundle.cookie_count
        existing.cookie_names_preview = bundle.cookie_names_preview
        existing.earliest_expiry = bundle.earliest_expiry
        existing.latest_expiry = bundle.latest_expiry
        existing.has_auth_cookies = bundle.has_auth_cookies
        existing.source = payload.source[:32]
        await db.commit()
        await db.refresh(existing)
        return _serialize_profile(existing)

    profile = CookieProfile(
        user_id=user.id,
        label=label,
        primary_domain=bundle.primary_domain,
        domains=bundle.domains,
        encrypted_payload=encrypted,
        cookie_count=bundle.cookie_count,
        cookie_names_preview=bundle.cookie_names_preview,
        earliest_expiry=bundle.earliest_expiry,
        latest_expiry=bundle.latest_expiry,
        has_auth_cookies=bundle.has_auth_cookies,
        source=payload.source[:32],
    )
    db.add(profile)
    await db.commit()
    await db.refresh(profile)
    return _serialize_profile(profile)


@router.delete("/{profile_id}")
async def delete_cookie_profile(
    profile_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    profile = await db.get(CookieProfile, profile_id)
    if not profile or profile.user_id != user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Cookie profile not found")
    await db.delete(profile)
    await db.commit()
    return {"ok": True}
