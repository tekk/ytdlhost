"""Application configuration backed by environment variables."""

from functools import lru_cache
from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "ytdlhost"
    app_version: str = "0.1.0"

    database_url: str = (
        "postgresql+asyncpg://ytdlhost:ytdlhost_change_me@db:5432/ytdlhost"
    )

    secret_key: str = "dev-insecure-secret-key-change-in-production-32chars"
    encryption_key: str = "dev-insecure-encryption-key-change-in-production"
    cookie_secure: bool = True
    session_ttl_hours: int = 24 * 30
    public_url: str = ""

    storage_backend: str = "local"  # local | s3
    media_root: Path = Path("/data/media")
    temp_root: Path = Path("/data/tmp")

    s3_endpoint_url: str = ""
    s3_bucket: str = "ytdlhost"
    s3_region: str = "us-east-1"
    s3_access_key: str = ""
    s3_secret_key: str = ""
    s3_prefix: str = "media"
    s3_force_path_style: bool = True

    puid: int = 1000
    pgid: int = 1000

    max_concurrent_downloads: int = 2
    ytdlp_user_agent: str = ""
    ytdlp_proxy: str = ""
    ffmpeg_threads: int = 0

    embedding_provider: str = "local"  # local | openai
    embedding_api_url: str = ""
    embedding_api_key: str = ""
    embedding_model: str = "text-embedding-3-small"

    static_dir: Path = Path("/app/static")


@lru_cache
def get_settings() -> Settings:
    return Settings()
