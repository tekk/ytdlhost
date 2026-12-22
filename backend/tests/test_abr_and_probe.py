from pathlib import Path

from app.services.downloader import (
    _resolve_available_subtitles,
    build_abr_hls_package,
    embed_subtitles_into_container,
    extract_embedded_subtitles_to_vtt,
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


def test_resolve_all_available_subtitles_filters_tlang_flood():
    # Simulate YouTube info dict with 4 manual languages + 150 machine-translated auto captions
    manual = {
        "en": [{"ext": "vtt", "name": "English", "url": "https://example.com/en.vtt"}],
        "sk": [{"ext": "vtt", "name": "Slovenčina", "url": "https://example.com/sk.vtt"}],
        "de": [{"ext": "vtt", "url": "https://example.com/de.vtt"}],
        "ja": [{"ext": "vtt", "name": "日本語", "url": "https://example.com/ja.vtt"}],
        "live_chat": [{"ext": "json", "url": "https://example.com/chat.json"}],
    }
    auto_caps = {
        "en-orig": [{"ext": "vtt", "url": "https://youtube.com/api/timedtext?v=1&lang=en"}],
        "es": [{"ext": "vtt", "url": "https://youtube.com/api/timedtext?v=1&lang=es"}],
    }
    for idx in range(50):
        auto_caps[f"tr-{idx}"] = [
            {"ext": "vtt", "url": f"https://youtube.com/api/timedtext?v=1&lang=en&tlang=tr-{idx}"}
        ]

    meta, manual_langs, auto_langs = _resolve_available_subtitles(
        {"language": "en", "subtitles": manual, "automatic_captions": auto_caps},
        include_auto=True,
    )
    assert set(manual_langs) == {"en", "sk", "de", "ja"}
    assert "live_chat" not in meta
    assert set(auto_langs) == {"en-orig", "es"}
    assert meta["de"]["name"] == "Deutsch"
    assert meta["es"]["auto"] is True


async def test_embed_and_extract_multilang_subtitles_inside_video_container(tmp_path: Path):
    src_mp4 = tmp_path / "video.mp4"
    src_mkv = tmp_path / "video.mkv"
    rc, _, err = await run_ffmpeg(
        [
            "-f",
            "lavfi",
            "-i",
            "testsrc=duration=2:size=640x360:rate=24",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=440:duration=2",
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            str(src_mp4),
        ]
    )
    assert rc == 0, err
    rc_mkv, _, err_mkv = await run_ffmpeg(["-i", str(src_mp4), "-c", "copy", str(src_mkv)])
    assert rc_mkv == 0, err_mkv

    subs_dir = tmp_path / "subs"
    subs_dir.mkdir()
    sample_tracks = [
        ("en", "English", False, "Hello world in English"),
        ("sk", "Slovenčina", False, "Ahoj svet po slovensky"),
        ("ja", "Japanese (Auto)", True, "こんにちは世界"),
    ]
    subs_meta = []
    for lang, label, is_auto, line in sample_tracks:
        vtt_file = subs_dir / f"{lang}.vtt"
        vtt_file.write_text(
            f"WEBVTT\nKind: captions\nLanguage: {lang}\n\n00:00:00.200 --> 00:00:01.800\n{line}\n",
            encoding="utf-8",
        )
        subs_meta.append(
            {"lang": lang, "label": label, "auto": is_auto, "file": f"subs/{lang}.vtt"}
        )

    # 1. Embed all 3 languages inside MP4 (mov_text) and MKV (srt) containers
    await embed_subtitles_into_container(src_mp4, tmp_path, subs_meta)
    await embed_subtitles_into_container(src_mkv, tmp_path, subs_meta)

    mp4_probe = await ffprobe_media(src_mp4)
    mp4_subs = [s for s in mp4_probe.get("streams", []) if s.get("codec_type") == "subtitle"]
    assert len(mp4_subs) == 3
    assert [s.get("codec_name") for s in mp4_subs] == ["mov_text", "mov_text", "mov_text"]
    assert [s.get("tags", {}).get("language") for s in mp4_subs] == ["eng", "slk", "jpn"]

    mkv_probe = await ffprobe_media(src_mkv)
    mkv_subs = [s for s in mkv_probe.get("streams", []) if s.get("codec_type") == "subtitle"]
    assert len(mkv_subs) == 3
    assert [s.get("tags", {}).get("language") for s in mkv_subs] == ["eng", "slk", "jpn"]
    assert [s.get("tags", {}).get("title") for s in mkv_subs] == [
        "English",
        "Slovenčina",
        "Japanese (Auto)",
    ]

    # 2. Extract embedded container subtitle streams into a fresh staging directory
    extract_dir = tmp_path / "extracted_stage"
    extract_dir.mkdir()
    extracted = await extract_embedded_subtitles_to_vtt(src_mp4, extract_dir, [])
    assert len(extracted) == 3
    assert {e["lang"] for e in extracted} == {"eng", "slk", "jpn"}
    eng_vtt = (extract_dir / "subs" / "eng.vtt").read_text(encoding="utf-8")
    assert "WEBVTT" in eng_vtt
    assert "Hello world in English" in eng_vtt

    # 3. Package ABR HLS with all subtitle languages in master.m3u8
    abr_dir = tmp_path / "abr_subs"
    await build_abr_hls_package(
        abr_dir=abr_dir,
        video_sources=[(360, src_mp4, True)],
        audio_source=src_mp4,
        duration_sec=2.0,
        subtitles=subs_meta,
        staging_dir=tmp_path,
    )
    master = (abr_dir / "master.m3u8").read_text(encoding="utf-8")
    assert '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English",LANGUAGE="en"' in master
    assert '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="Slovenčina",LANGUAGE="sk"' in master
    assert '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="Japanese (Auto)",LANGUAGE="ja"' in master
    assert 'SUBTITLES="subs"' in master
    assert (abr_dir / "subs" / "sk" / "track.vtt").is_file()
    assert (abr_dir / "subs" / "sk" / "index.m3u8").is_file()
