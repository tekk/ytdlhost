from pathlib import Path

import pytest

from app.services.storage import LocalNFSStorage, parse_byte_range


def test_parse_byte_range():
    assert parse_byte_range("bytes=0-99", 1000) == (0, 99)
    assert parse_byte_range("bytes=500-", 1000) == (500, 999)
    assert parse_byte_range("bytes=-100", 1000) == (900, 999)
    assert parse_byte_range("bytes=2000-2500", 1000) is None
    assert parse_byte_range("invalid", 1000) is None


async def test_local_nfs_storage_import_stream_and_safety(tmp_path: Path):
    media_root = tmp_path / "media"
    staging = tmp_path / "staging"
    staging.mkdir()
    (staging / "video.bin").write_bytes(b"0123456789ABCDEF")
    (staging / "abr").mkdir()
    (staging / "abr" / "master.m3u8").write_text("#EXTM3U\n", encoding="utf-8")

    store = LocalNFSStorage(media_root)
    total = await store.import_directory(staging, "2026/12/item1")
    assert total == 16 + len("#EXTM3U\n")

    meta = await store.stat_file("2026/12/item1/video.bin")
    assert meta is not None and meta.size_bytes == 16

    # Stream partial byte range [4, 9]
    chunks = []
    stream = await store.open_range_stream("2026/12/item1/video.bin", 4, 9)
    async for chunk in stream:
        chunks.append(chunk)
    assert b"".join(chunks) == b"456789"

    # Path traversal blocked
    with pytest.raises(ValueError):
        await store.stat_file("../../etc/passwd")

    health = await store.health_check()
    assert health["ok"] is True and health["free_bytes"] > 0

    await store.delete_directory("2026/12/item1")
    assert await store.stat_file("2026/12/item1/video.bin") is None
