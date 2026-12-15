"""Runtime settings resolution merging DB SystemSetting rows with environment defaults."""

from __future__ import annotations

from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.models import SystemSetting
from app.security import decrypt_secret, encrypt_secret
from app.services.storage import LocalNFSStorage, S3Storage, StorageBackend

DEFAULT_DOWNLOAD_SETTINGS = {
    "default_mode": "abr",
    "abr_ladder": [1080, 720, 480, 360],
    "preferred_vcodec": "avc1",
    "preferred_acodec": "aac",
    "container": "mp4",
    "audio_format": "m4a",
    "max_concurrent": 2,
    "embed_subtitles": True,
    "embed_chapters": True,
    "sponsorblock": False,
    "keep_flat_mp4_with_abr": True,
    "proxy_url": "",
    "user_agent": "",
}


async def get_setting_dict(db: AsyncSession, key: str, default: dict | None = None) -> dict:
    row = await db.get(SystemSetting, key)
    if row and isinstance(row.value, dict):
        return dict(row.value)
    return dict(default or {})


async def put_setting_dict(db: AsyncSession, key: str, value: dict) -> dict:
    row = await db.get(SystemSetting, key)
    if row:
        row.value = value
    else:
        row = SystemSetting(key=key, value=value)
        db.add(row)
    await db.commit()
    return dict(row.value)


async def get_effective_storage_config(db: AsyncSession) -> dict:
    settings = get_settings()
    stored = await get_setting_dict(db, "storage_config")
    cfg = {
        "backend": stored.get("backend") or settings.storage_backend or "local",
        "media_root": str(settings.media_root),
        "s3_endpoint_url": stored.get("s3_endpoint_url")
        if "s3_endpoint_url" in stored
        else settings.s3_endpoint_url,
        "s3_bucket": stored.get("s3_bucket") or settings.s3_bucket,
        "s3_region": stored.get("s3_region") or settings.s3_region,
        "s3_prefix": stored.get("s3_prefix")
        if "s3_prefix" in stored
        else settings.s3_prefix,
        "s3_force_path_style": stored.get(
            "s3_force_path_style", settings.s3_force_path_style
        ),
        "s3_access_key": settings.s3_access_key,
        "s3_secret_key": settings.s3_secret_key,
    }
    if stored.get("s3_access_key_enc"):
        try:
            cfg["s3_access_key"] = decrypt_secret(
                stored["s3_access_key_enc"], settings.encryption_key
            )
        except Exception:
            pass
    if stored.get("s3_secret_key_enc"):
        try:
            cfg["s3_secret_key"] = decrypt_secret(
                stored["s3_secret_key_enc"], settings.encryption_key
            )
        except Exception:
            pass
    return cfg


async def save_storage_config(db: AsyncSession, payload: dict) -> dict:
    settings = get_settings()
    existing = await get_setting_dict(db, "storage_config")
    new_cfg = {
        "backend": payload.get("backend", "local"),
        "s3_endpoint_url": payload.get("s3_endpoint_url", ""),
        "s3_bucket": payload.get("s3_bucket", "ytdlhost"),
        "s3_region": payload.get("s3_region", "us-east-1"),
        "s3_prefix": payload.get("s3_prefix", "media"),
        "s3_force_path_style": bool(payload.get("s3_force_path_style", True)),
        "s3_access_key_enc": existing.get("s3_access_key_enc", ""),
        "s3_secret_key_enc": existing.get("s3_secret_key_enc", ""),
    }
    if payload.get("s3_access_key"):
        new_cfg["s3_access_key_enc"] = encrypt_secret(
            payload["s3_access_key"], settings.encryption_key
        )
    if payload.get("s3_secret_key"):
        new_cfg["s3_secret_key_enc"] = encrypt_secret(
            payload["s3_secret_key"], settings.encryption_key
        )
    await put_setting_dict(db, "storage_config", new_cfg)
    return await get_effective_storage_config(db)


def build_storage_backend(cfg: dict) -> StorageBackend:
    if cfg.get("backend") == "s3":
        return S3Storage(
            bucket=cfg["s3_bucket"],
            region=cfg.get("s3_region") or "us-east-1",
            endpoint_url=cfg.get("s3_endpoint_url") or "",
            access_key=cfg.get("s3_access_key") or "",
            secret_key=cfg.get("s3_secret_key") or "",
            prefix=cfg.get("s3_prefix") or "media",
            force_path_style=bool(cfg.get("s3_force_path_style", True)),
        )
    settings = get_settings()
    return LocalNFSStorage(settings.media_root)


async def get_storage_backend(db: AsyncSession) -> StorageBackend:
    cfg = await get_effective_storage_config(db)
    return build_storage_backend(cfg)


async def get_effective_download_defaults(db: AsyncSession) -> dict:
    settings = get_settings()
    defaults = dict(DEFAULT_DOWNLOAD_SETTINGS)
    defaults["max_concurrent"] = settings.max_concurrent_downloads
    defaults["proxy_url"] = settings.ytdlp_proxy
    defaults["user_agent"] = settings.ytdlp_user_agent
    stored = await get_setting_dict(db, "download_defaults")
    defaults.update({k: v for k, v in stored.items() if v is not None})
    return defaults


async def get_effective_embedding_config(db: AsyncSession) -> dict:
    settings = get_settings()
    stored = await get_setting_dict(db, "embedding_config")
    cfg = {
        "provider": stored.get("provider") or settings.embedding_provider or "local",
        "api_url": stored.get("api_url")
        if "api_url" in stored
        else settings.embedding_api_url,
        "model": stored.get("model") or settings.embedding_model or "text-embedding-3-small",
        "api_key": settings.embedding_api_key,
    }
    if stored.get("api_key_enc"):
        try:
            cfg["api_key"] = decrypt_secret(
                stored["api_key_enc"], settings.encryption_key
            )
        except Exception:
            pass
    return cfg


async def save_embedding_config(db: AsyncSession, payload: dict) -> dict:
    settings = get_settings()
    existing = await get_setting_dict(db, "embedding_config")
    new_cfg = {
        "provider": payload.get("provider", "local"),
        "api_url": payload.get("api_url", ""),
        "model": payload.get("model", "text-embedding-3-small"),
        "api_key_enc": existing.get("api_key_enc", ""),
    }
    if payload.get("api_key"):
        new_cfg["api_key_enc"] = encrypt_secret(
            payload["api_key"], settings.encryption_key
        )
    await put_setting_dict(db, "embedding_config", new_cfg)
    return await get_effective_embedding_config(db)
