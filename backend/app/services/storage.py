"""Unified Storage Backend supporting Local/NFS (EXDEV-safe) and S3-compatible object storage."""

from __future__ import annotations

import asyncio
import mimetypes
import os
import shutil
from abc import ABC, abstractmethod
from dataclasses import dataclass
from pathlib import Path
from typing import AsyncIterator

import boto3
from botocore.config import Config as BotoConfig
from botocore.exceptions import ClientError

CHUNK_SIZE = 64 * 1024

EXTRA_MIME_TYPES = {
    ".m3u8": "application/vnd.apple.mpegurl",
    ".m4s": "video/iso.segment",
    ".mp4": "video/mp4",
    ".m4a": "audio/mp4",
    ".mp3": "audio/mpeg",
    ".opus": "audio/ogg",
    ".ogg": "audio/ogg",
    ".webm": "video/webm",
    ".mkv": "video/x-matroska",
    ".ts": "video/mp2t",
    ".vtt": "text/vtt",
    ".srt": "application/x-subrip",
    ".webp": "image/webp",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
}


def guess_content_type(path_or_key: str) -> str:
    suffix = Path(path_or_key).suffix.lower()
    if suffix in EXTRA_MIME_TYPES:
        return EXTRA_MIME_TYPES[suffix]
    guessed, _ = mimetypes.guess_type(path_or_key)
    return guessed or "application/octet-stream"


def parse_byte_range(range_header: str | None, total_size: int) -> tuple[int, int] | None:
    """Parse HTTP Range header like 'bytes=0-1023' or 'bytes=1024-' safely."""
    if not range_header or total_size <= 0:
        return None
    header = range_header.strip().lower()
    if not header.startswith("bytes="):
        return None
    spec = header[6:].split(",", 1)[0].strip()
    if "-" not in spec:
        return None
    start_s, end_s = spec.split("-", 1)
    try:
        if start_s == "":
            suffix_len = int(end_s)
            if suffix_len <= 0:
                return None
            start = max(0, total_size - suffix_len)
            end = total_size - 1
        else:
            start = int(start_s)
            end = int(end_s) if end_s else total_size - 1
    except ValueError:
        return None

    if start < 0 or start >= total_size or end < start:
        return None
    return start, min(end, total_size - 1)


@dataclass
class StoredFileMeta:
    size_bytes: int
    content_type: str


class StorageBackend(ABC):
    name: str

    @abstractmethod
    async def import_directory(self, local_dir: Path, target_rel_dir: str) -> int:
        """Persist all files from local_dir into target_rel_dir and return total bytes."""

    @abstractmethod
    async def delete_directory(self, target_rel_dir: str) -> None:
        """Delete all stored assets under target_rel_dir."""

    @abstractmethod
    async def stat_file(self, rel_path: str) -> StoredFileMeta | None:
        """Return size & mime type of a stored relative path, or None if missing."""

    @abstractmethod
    async def read_bytes(self, rel_path: str) -> bytes:
        """Read a small file (such as m3u8 playlist, vtt, thumbnail) into memory."""

    @abstractmethod
    async def open_range_stream(
        self, rel_path: str, start: int, end: int
    ) -> AsyncIterator[bytes]:
        """Yield byte chunks between [start, end] inclusive."""

    @abstractmethod
    async def health_check(self) -> dict:
        """Return storage diagnostics (free space or bucket connectivity)."""


class LocalNFSStorage(StorageBackend):
    name = "local"

    def __init__(self, media_root: Path):
        self.media_root = media_root.resolve()
        self.media_root.mkdir(parents=True, exist_ok=True)

    def _safe_resolve(self, rel_path: str) -> Path:
        clean = rel_path.lstrip("/").replace("\\", "/")
        candidate = (self.media_root / clean).resolve()
        if candidate != self.media_root and self.media_root not in candidate.parents:
            raise ValueError("Path escapes media_root")
        return candidate

    def _copy_atomic_sync(self, src: Path, dst: Path) -> int:
        dst.parent.mkdir(parents=True, exist_ok=True)
        tmp_dst = dst.parent / f".tmp.{dst.name}.{os.getpid()}"
        try:
            shutil.copy2(src, tmp_dst)
            with open(tmp_dst, "rb") as fh:
                os.fsync(fh.fileno())
            os.replace(tmp_dst, dst)
            return dst.stat().st_size
        finally:
            if tmp_dst.exists():
                tmp_dst.unlink(missing_ok=True)

    async def import_directory(self, local_dir: Path, target_rel_dir: str) -> int:
        dest_root = self._safe_resolve(target_rel_dir)

        def _worker() -> int:
            total = 0
            for path in local_dir.rglob("*"):
                if path.is_file():
                    rel = path.relative_to(local_dir)
                    dst = self._safe_resolve(f"{target_rel_dir}/{rel.as_posix()}")
                    total += self._copy_atomic_sync(path, dst)
            return total

        return await asyncio.to_thread(_worker)

    async def delete_directory(self, target_rel_dir: str) -> None:
        target = self._safe_resolve(target_rel_dir)
        await asyncio.to_thread(shutil.rmtree, target, True)

    async def stat_file(self, rel_path: str) -> StoredFileMeta | None:
        target = self._safe_resolve(rel_path)

        def _stat():
            if not target.is_file():
                return None
            return StoredFileMeta(
                size_bytes=target.stat().st_size,
                content_type=guess_content_type(str(target)),
            )

        return await asyncio.to_thread(_stat)

    async def read_bytes(self, rel_path: str) -> bytes:
        target = self._safe_resolve(rel_path)
        if not target.is_file():
            raise FileNotFoundError(rel_path)
        return await asyncio.to_thread(target.read_bytes)

    async def open_range_stream(
        self, rel_path: str, start: int, end: int
    ) -> AsyncIterator[bytes]:
        target = self._safe_resolve(rel_path)
        if not target.is_file():
            raise FileNotFoundError(rel_path)

        async def _gen() -> AsyncIterator[bytes]:
            fh = await asyncio.to_thread(open, target, "rb")
            try:
                await asyncio.to_thread(fh.seek, start)
                remaining = end - start + 1
                while remaining > 0:
                    chunk = await asyncio.to_thread(
                        fh.read, min(CHUNK_SIZE, remaining)
                    )
                    if not chunk:
                        break
                    remaining -= len(chunk)
                    yield chunk
            finally:
                await asyncio.to_thread(fh.close)

        return _gen()

    async def health_check(self) -> dict:
        def _usage():
            usage = shutil.disk_usage(self.media_root)
            return {
                "backend": "local",
                "media_root": str(self.media_root),
                "total_bytes": usage.total,
                "used_bytes": usage.used,
                "free_bytes": usage.free,
                "ok": True,
            }

        return await asyncio.to_thread(_usage)


class S3Storage(StorageBackend):
    name = "s3"

    def __init__(
        self,
        bucket: str,
        region: str = "us-east-1",
        endpoint_url: str = "",
        access_key: str = "",
        secret_key: str = "",
        prefix: str = "media",
        force_path_style: bool = True,
    ):
        self.bucket = bucket
        self.prefix = prefix.strip("/")
        cfg = BotoConfig(
            region_name=region or "us-east-1",
            s3={"addressing_style": "path" if force_path_style else "virtual"},
            retries={"max_attempts": 3, "mode": "standard"},
        )
        kwargs: dict = {"config": cfg}
        if endpoint_url:
            kwargs["endpoint_url"] = endpoint_url
        if access_key and secret_key:
            kwargs["aws_access_key_id"] = access_key
            kwargs["aws_secret_access_key"] = secret_key
        self.client = boto3.client("s3", **kwargs)

    def _key(self, rel_path: str) -> str:
        clean = rel_path.lstrip("/").replace("\\", "/")
        if self.prefix:
            return f"{self.prefix}/{clean}"
        return clean

    async def import_directory(self, local_dir: Path, target_rel_dir: str) -> int:
        def _upload() -> int:
            total = 0
            for path in local_dir.rglob("*"):
                if not path.is_file():
                    continue
                rel = path.relative_to(local_dir).as_posix()
                key = self._key(f"{target_rel_dir}/{rel}")
                ctype = guess_content_type(path.name)
                self.client.upload_file(
                    str(path),
                    self.bucket,
                    key,
                    ExtraArgs={"ContentType": ctype},
                )
                total += path.stat().st_size
            return total

        return await asyncio.to_thread(_upload)

    async def delete_directory(self, target_rel_dir: str) -> None:
        prefix = self._key(target_rel_dir).rstrip("/") + "/"

        def _delete():
            paginator = self.client.get_paginator("list_objects_v2")
            for page in paginator.paginate(Bucket=self.bucket, Prefix=prefix):
                objs = [{"Key": o["Key"]} for o in page.get("Contents", [])]
                if objs:
                    self.client.delete_objects(Bucket=self.bucket, Delete={"Objects": objs})

        await asyncio.to_thread(_delete)

    async def stat_file(self, rel_path: str) -> StoredFileMeta | None:
        key = self._key(rel_path)

        def _head():
            try:
                res = self.client.head_object(Bucket=self.bucket, Key=key)
                return StoredFileMeta(
                    size_bytes=int(res["ContentLength"]),
                    content_type=res.get("ContentType") or guess_content_type(rel_path),
                )
            except ClientError:
                return None

        return await asyncio.to_thread(_head)

    async def read_bytes(self, rel_path: str) -> bytes:
        key = self._key(rel_path)

        def _read():
            try:
                res = self.client.get_object(Bucket=self.bucket, Key=key)
                return res["Body"].read()
            except ClientError as exc:
                raise FileNotFoundError(rel_path) from exc

        return await asyncio.to_thread(_read)

    async def open_range_stream(
        self, rel_path: str, start: int, end: int
    ) -> AsyncIterator[bytes]:
        key = self._key(rel_path)

        def _open():
            return self.client.get_object(
                Bucket=self.bucket, Key=key, Range=f"bytes={start}-{end}"
            )

        res = await asyncio.to_thread(_open)
        body = res["Body"]

        async def _gen() -> AsyncIterator[bytes]:
            try:
                while True:
                    chunk = await asyncio.to_thread(body.read, CHUNK_SIZE)
                    if not chunk:
                        break
                    yield chunk
            finally:
                await asyncio.to_thread(body.close)

        return _gen()

    async def health_check(self) -> dict:
        probe_key = self._key("_healthcheck/.probe")

        def _check():
            self.client.head_bucket(Bucket=self.bucket)
            self.client.put_object(Bucket=self.bucket, Key=probe_key, Body=b"ok")
            self.client.delete_object(Bucket=self.bucket, Key=probe_key)
            return {
                "backend": "s3",
                "bucket": self.bucket,
                "prefix": self.prefix,
                "ok": True,
            }

        return await asyncio.to_thread(_check)
