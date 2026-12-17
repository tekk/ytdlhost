from pathlib import Path

from app.services.downloader import (
    build_abr_hls_package,
    ffprobe_media,
    provider_badge_for_extractor,
    run_ffmpeg,
)


def test_provider_badges():
    assert provider_badge_for_extractor("youtube") == "YT"
    assert provider_badge_for_extractor("youtube:music") == "YTM"
    assert provider_badge_for_extractor("TikTok") == "TT"
    assert provider_badge_for_extractor("instagram") == "IG"
    assert provider_badge_for_extractor("twitter") == "X"
    assert provider_badge_for_extractor("custom_site") == "WEB"


async def test_abr_hls_packaging_with_real_ffmpeg(tmp_path: Path):
    src = tmp_path / "source.mp4"
    # Generate synthetic 3s 1280x720 H.264 + AAC media
    rc, _, err = await run_ffmpeg(
        [
            "-f",
            "lavfi",
            "-i",
            "testsrc=duration=3:size=1280x720:rate=24",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=440:duration=3",
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-b:a",
            "128k",
            str(src),
        ]
    )
    assert rc == 0, f"Synthetic video creation failed: {err}"
    assert src.exists()

    abr_dir = tmp_path / "abr"
    master_rel, tracks = await build_abr_hls_package(
        abr_dir=abr_dir,
        video_sources=[
            (720, src, True),   # native copy test
            (480, src, False),  # downscale transcode test
            (360, src, False),  # downscale transcode test
        ],
        audio_source=src,
        duration_sec=3.0,
    )

    assert master_rel == "abr/master.m3u8"
    master_text = (abr_dir / "master.m3u8").read_text(encoding="utf-8")
    assert "#EXTM3U" in master_text
    assert "#EXT-X-VERSION:6" in master_text
    assert '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio"' in master_text
    assert "v720/index.m3u8" in master_text
    assert "v480/index.m3u8" in master_text
    assert "v360/index.m3u8" in master_text
    assert 'avc1.6400-' not in master_text
    import re
    codecs_matches = re.findall(r'CODECS="([^"]+)"', master_text)
    assert len(codecs_matches) == 3
    for cm in codecs_matches:
        assert re.match(r'^avc1\.[0-9a-f]{6},mp4a\.40\.2$', cm), f"Invalid RFC 6381 codecs: {cm}"

    # Verify segments & init.mp4 exist and probe cleanly
    assert (abr_dir / "audio" / "index.m3u8").is_file()
    assert (abr_dir / "v720" / "init.mp4").is_file()
    assert (abr_dir / "v480" / "init.mp4").is_file()
    assert (abr_dir / "v360" / "init.mp4").is_file()

    probe_360 = await ffprobe_media(abr_dir / "v360" / "init.mp4")
    vstreams = [s for s in probe_360.get("streams", []) if s.get("codec_type") == "video"]
    assert vstreams and vstreams[0]["height"] == 360

    abr_variants = [t for t in tracks if t["track_type"] == "abr_variant"]
    assert len(abr_variants) == 3
    assert {t["height"] for t in abr_variants} == {720, 480, 360}
