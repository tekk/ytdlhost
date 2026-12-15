"""System health, HTTP/3 protocol detection, initial setup wizard, and admin settings."""

from __future__ import annotations

import shutil
import subprocess
from typing import Any

import yt_dlp
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db import get_db
from app.dependencies import (
    SESSION_COOKIE_NAME,
    get_optional_user,
    is_setup_completed,
    require_admin,
)
from app.models import User, UserSession
from app.security import generate_token, hash_password, hash_token, parse_device_label
from app.services.runtime_settings import (
    build_storage_backend,
    get_effective_download_defaults,
    get_effective_embedding_config,
    get_effective_storage_config,
    get_setting_dict,
    put_setting_dict,
    save_embedding_config,
    save_storage_config,
)
from datetime import datetime, timedelta, timezone

router = APIRouter(prefix="/api", tags=["system"])


def _detect_protocol(request: Request) -> str:
    proto = request.headers.get("x-request-protocol") or ""
    if proto:
        return proto.upper()
    http_ver = request.scope.get("http_version", "1.1")
    return f"HTTP/{http_ver}"


def _get_ffmpeg_version() -> str:
    try:
        out = subprocess.check_output(["ffmpeg", "-version"], text=True, timeout=2)
        first = out.splitlines()[0] if out else ""
        return first.replace("ffmpeg version ", "").split(" Copyright")[0].strip()
    except Exception:
        return "unavailable"


def _get_deno_version() -> str:
    if not shutil.which("deno"):
        return "not-installed"
    try:
        out = subprocess.check_output(["deno", "--version"], text=True, timeout=2)
        return out.splitlines()[0].replace("deno ", "").strip()
    except Exception:
        return "unavailable"


class StorageConfigPayload(BaseModel):
    backend: str = Field(default="local", pattern="^(local|s3)$")
    s3_endpoint_url: str = ""
    s3_bucket: str = "ytdlhost"
    s3_region: str = "us-east-1"
    s3_prefix: str = "media"
    s3_force_path_style: bool = True
    s3_access_key: str = ""
    s3_secret_key: str = ""


class DownloadDefaultsPayload(BaseModel):
    default_mode: str = Field(default="abr", pattern="^(abr|single|audio)$")
    abr_ladder: list[int] = Field(default_factory=lambda: [1080, 720, 480, 360])
    preferred_vcodec: str = "avc1"
    preferred_acodec: str = "aac"
    container: str = "mp4"
    audio_format: str = "m4a"
    max_concurrent: int = Field(default=2, ge=1, le=6)
    embed_subtitles: bool = True
    embed_chapters: bool = True
    sponsorblock: bool = False
    keep_flat_mp4_with_abr: bool = True
    proxy_url: str = ""
    user_agent: str = ""


class EmbeddingConfigPayload(BaseModel):
    provider: str = Field(default="local", pattern="^(local|openai)$")
    api_url: str = ""
    api_key: str = ""
    model: str = "text-embedding-3-small"


class SetupCompletePayload(BaseModel):
    username: str = Field(min_length=2, max_length=64)
    display_name: str = Field(default="Admin", min_length=1, max_length=128)
    password: str = Field(min_length=8, max_length=256)
    site_name: str = Field(default="ytdlhost", min_length=1, max_length=80)
    storage: StorageConfigPayload = Field(default_factory=StorageConfigPayload)
    downloads: DownloadDefaultsPayload = Field(default_factory=DownloadDefaultsPayload)
    embeddings: EmbeddingConfigPayload = Field(default_factory=EmbeddingConfigPayload)


class UpdateSettingsPayload(BaseModel):
    site_name: str | None = None
    storage: StorageConfigPayload | None = None
    downloads: DownloadDefaultsPayload | None = None
    embeddings: EmbeddingConfigPayload | None = None


@router.get("/health")
async def health_check(request: Request, db: AsyncSession = Depends(get_db)):
    settings = get_settings()
    await db.execute(text("SELECT 1"))
    return {
        "status": "ok",
        "version": settings.app_version,
        "ytdlp_version": yt_dlp.version.__version__,
        "protocol": _detect_protocol(request),
    }


@router.get("/system/status")
async def system_status(request: Request, db: AsyncSession = Depends(get_db)):
    completed = await is_setup_completed(db)
    site = await get_setting_dict(db, "site_config", {"site_name": "ytdlhost"})
    return {
        "setup_completed": completed,
        "site_name": site.get("site_name", "ytdlhost"),
        "protocol": _detect_protocol(request),
        "ytdlp_version": yt_dlp.version.__version__,
        "http3_hint": "HTTP/3" in _detect_protocol(request),
    }


@router.get("/system/info")
async def system_info(
    request: Request,
    user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    settings = get_settings()
    storage_cfg = await get_effective_storage_config(db)
    dl_defaults = await get_effective_download_defaults(db)
    emb_cfg = await get_effective_embedding_config(db)
    site = await get_setting_dict(db, "site_config", {"site_name": "ytdlhost"})

    storage = build_storage_backend(storage_cfg)
    try:
        storage_health = await storage.health_check()
    except Exception as exc:
        storage_health = {"backend": storage_cfg["backend"], "ok": False, "error": str(exc)}

    return {
        "site_name": site.get("site_name", "ytdlhost"),
        "protocol": _detect_protocol(request),
        "versions": {
            "app": settings.app_version,
            "yt_dlp": yt_dlp.version.__version__,
            "ffmpeg": _get_ffmpeg_version(),
            "deno": _get_deno_version(),
        },
        "runtime": {
            "puid": settings.puid,
            "pgid": settings.pgid,
            "media_root": str(settings.media_root),
            "temp_root": str(settings.temp_root),
            "public_url": settings.public_url,
        },
        "storage": {
            "backend": storage_cfg["backend"],
            "media_root": storage_cfg["media_root"],
            "s3_endpoint_url": storage_cfg["s3_endpoint_url"],
            "s3_bucket": storage_cfg["s3_bucket"],
            "s3_region": storage_cfg["s3_region"],
            "s3_prefix": storage_cfg["s3_prefix"],
            "s3_force_path_style": storage_cfg["s3_force_path_style"],
            "has_s3_credentials": bool(
                storage_cfg.get("s3_access_key") and storage_cfg.get("s3_secret_key")
            ),
            "health": storage_health,
        },
        "downloads": dl_defaults,
        "embeddings": {
            "provider": emb_cfg["provider"],
            "api_url": emb_cfg["api_url"],
            "model": emb_cfg["model"],
            "has_api_key": bool(emb_cfg.get("api_key")),
        },
    }


@router.post("/setup/test-storage")
async def test_storage_connection(
    payload: StorageConfigPayload,
    request: Request,
    db: AsyncSession = Depends(get_db),
    user: User | None = Depends(get_optional_user),
):
    if await is_setup_completed(db):
        if not user or not user.is_admin:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Admin access required",
            )
    existing = await get_effective_storage_config(db)
    cfg: dict[str, Any] = payload.model_dump()
    if not cfg.get("s3_access_key"):
        cfg["s3_access_key"] = existing.get("s3_access_key", "")
    if not cfg.get("s3_secret_key"):
        cfg["s3_secret_key"] = existing.get("s3_secret_key", "")

    backend = build_storage_backend(cfg)
    try:
        result = await backend.health_check()
        return {"ok": True, "details": result}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


@router.post("/setup/complete")
async def complete_setup(
    payload: SetupCompletePayload,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    if await is_setup_completed(db):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Initial setup has already been completed",
        )

    username = payload.username.strip().lower()
    if not username.replace("_", "").replace("-", "").replace(".", "").isalnum():
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Username may contain letters, numbers, dots, underscores, and hyphens",
        )

    admin = User(
        username=username,
        display_name=payload.display_name.strip() or username,
        password_hash=hash_password(payload.password),
        is_admin=True,
        is_active=True,
    )
    db.add(admin)
    await db.flush()

    await put_setting_dict(db, "site_config", {"site_name": payload.site_name.strip()})
    await save_storage_config(db, payload.storage.model_dump())
    await put_setting_dict(db, "download_defaults", payload.downloads.model_dump())
    await save_embedding_config(db, payload.embeddings.model_dump())
    await put_setting_dict(db, "setup_completed", {"completed": True})

    settings = get_settings()
    raw_session = generate_token("sess", 32)
    expires_at = datetime.now(timezone.utc) + timedelta(hours=settings.session_ttl_hours)
    ua = request.headers.get("user-agent")
    sess = UserSession(
        user_id=admin.id,
        token_hash=hash_token(raw_session, settings.secret_key),
        user_agent=ua,
        device_label=parse_device_label(ua),
        ip_address=request.client.host if request.client else None,
        expires_at=expires_at,
    )
    db.add(sess)
    await db.commit()

    is_https = (
        request.url.scheme == "https"
        or request.headers.get("x-forwarded-proto") == "https"
    )
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=raw_session,
        httponly=True,
        samesite="lax",
        secure=settings.cookie_secure and is_https,
        max_age=settings.session_ttl_hours * 3600,
        path="/",
    )

    return {
        "ok": True,
        "user": {
            "id": str(admin.id),
            "username": admin.username,
            "display_name": admin.display_name,
            "is_admin": admin.is_admin,
        },
    }


@router.put("/system/settings")
async def update_system_settings(
    payload: UpdateSettingsPayload,
    user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    if payload.site_name is not None:
        await put_setting_dict(
            db, "site_config", {"site_name": payload.site_name.strip() or "ytdlhost"}
        )
    if payload.storage is not None:
        await save_storage_config(db, payload.storage.model_dump())
    if payload.downloads is not None:
        await put_setting_dict(db, "download_defaults", payload.downloads.model_dump())
    if payload.embeddings is not None:
        await save_embedding_config(db, payload.embeddings.model_dump())

    return {"ok": True}
