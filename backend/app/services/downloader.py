"""yt-dlp multi-provider extractor, format inspector, and Adaptive Bitrate (ABR) HLS packager."""

from __future__ import annotations

import asyncio
import json
import logging
import re
import shutil
import threading
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

import yt_dlp

logger = logging.getLogger(__name__)


class JobCancelledError(Exception):
    """Raised when a user cancels an active download or transcode job."""


PROVIDER_BADGE_MAP: list[tuple[str, str]] = [
    ("youtube:music", "YTM"),
    ("youtube", "YT"),
    ("tiktok", "TT"),
    ("instagram", "IG"),
    ("twitter", "X"),
    ("reddit", "RD"),
    ("vimeo", "VM"),
    ("twitch", "TW"),
    ("soundcloud", "SC"),
    ("facebook", "FB"),
    ("bilibili", "BL"),
    ("bluesky", "BS"),
    ("dailymotion", "DM"),
    ("bandcamp", "BC"),
    ("kick", "KK"),
    ("rumble", "RB"),
    ("peertube", "PT"),
]

TARGET_BITRATE_BY_HEIGHT = {
    2160: 14000,
    1440: 7500,
    1080: 4200,
    720: 2100,
    480: 1000,
    360: 550,
    240: 300,
}

DEFAULT_LADDER = [1080, 720, 480, 360]


def provider_badge_for_extractor(extractor: str | None) -> str:
    key = (extractor or "").lower()
    for needle, badge in PROVIDER_BADGE_MAP:
        if needle in key:
            return badge
    return "WEB"


def _detect_js_runtimes() -> dict[str, dict]:
    runtimes: dict[str, dict] = {}
    if deno := shutil.which("deno"):
        runtimes["deno"] = {"path": deno}
    elif node := shutil.which("node"):
        runtimes["node"] = {"path": node}
    return runtimes


def _build_base_ydl_opts(
    cookie_path: Path | None = None,
    proxy_url: str = "",
    user_agent: str = "",
) -> dict[str, Any]:
    opts: dict[str, Any] = {
        "quiet": True,
        "no_warnings": True,
        "ignoreerrors": False,
        "no_color": True,
        "retries": 4,
        "fragment_retries": 4,
        "concurrent_fragment_downloads": 4,
    }
    js_runtimes = _detect_js_runtimes()
    if js_runtimes:
        opts["js_runtimes"] = js_runtimes
    if cookie_path is not None:
        opts["cookiefile"] = str(cookie_path)
    if proxy_url:
        opts["proxy"] = proxy_url
    if user_agent:
        opts["http_headers"] = {"User-Agent": user_agent}
    return opts


def _safe_int(val: Any, default: int = 0) -> int:
    try:
        return int(round(float(val)))
    except (TypeError, ValueError):
        return default


def _safe_float(val: Any, default: float = 0.0) -> float:
    try:
        return float(val)
    except (TypeError, ValueError):
        return default


def _simplify_formats(raw_formats: list[dict[str, Any]]) -> tuple[list[dict], list[dict], list[dict]]:
    video_only: list[dict] = []
    audio_only: list[dict] = []
    muxed: list[dict] = []

    for f in raw_formats or []:
        fmt_id = str(f.get("format_id") or "")
        if not fmt_id:
            continue
        vcodec = str(f.get("vcodec") or "none")
        acodec = str(f.get("acodec") or "none")
        has_v = vcodec != "none" and not vcodec.startswith("images")
        has_a = acodec != "none"
        if not has_v and not has_a:
            continue

        entry = {
            "format_id": fmt_id,
            "ext": str(f.get("ext") or ""),
            "height": _safe_int(f.get("height")),
            "width": _safe_int(f.get("width")),
            "fps": _safe_float(f.get("fps")),
            "vcodec": vcodec,
            "acodec": acodec,
            "tbr": _safe_float(f.get("tbr")),
            "vbr": _safe_float(f.get("vbr")),
            "abr": _safe_float(f.get("abr")),
            "asr": _safe_int(f.get("asr")),
            "filesize": _safe_int(f.get("filesize") or f.get("filesize_approx")),
            "format_note": str(f.get("format_note") or ""),
            "language": str(f.get("language") or ""),
            "dynamic_range": str(f.get("dynamic_range") or "SDR"),
        }
        if has_v and has_a:
            muxed.append(entry)
        elif has_v:
            video_only.append(entry)
        elif has_a:
            audio_only.append(entry)

    video_only.sort(key=lambda x: (x["height"], x["fps"], x["tbr"]), reverse=True)
    audio_only.sort(key=lambda x: (x["abr"], x["tbr"]), reverse=True)
    muxed.sort(key=lambda x: (x["height"], x["tbr"]), reverse=True)
    return video_only, audio_only, muxed


def probe_url_sync(
    url: str,
    cookie_path: Path | None = None,
    proxy_url: str = "",
    user_agent: str = "",
) -> dict[str, Any]:
    """Probe metadata, playlist entries, formats, chapters, and subtitles using yt-dlp."""
    opts = _build_base_ydl_opts(cookie_path, proxy_url, user_agent)
    opts["extract_flat"] = "in_playlist"
    opts["skip_download"] = True

    with yt_dlp.YoutubeDL(opts) as ydl:
        info = ydl.extract_info(url, download=False)

    if not info:
        raise ValueError("No media information extracted from URL")

    extractor = str(info.get("extractor") or info.get("ie_key") or "generic")
    extractor_key = str(info.get("extractor_key") or extractor)
    badge = provider_badge_for_extractor(extractor)

    if info.get("_type") == "playlist" or "entries" in info:
        entries_raw = list(info.get("entries") or [])
        entries = []
        for idx, item in enumerate(entries_raw[:250], start=1):
            if not item:
                continue
            item_url = item.get("webpage_url") or item.get("url") or ""
            if item_url and not str(item_url).startswith("http") and "youtube" in extractor.lower():
                item_url = f"https://www.youtube.com/watch?v={item_url}"
            thumbs = item.get("thumbnails") or []
            thumb = item.get("thumbnail") or (thumbs[-1].get("url") if thumbs else None)
            entries.append(
                {
                    "index": idx,
                    "id": str(item.get("id") or idx),
                    "title": str(item.get("title") or f"Track {idx}"),
                    "url": str(item_url),
                    "duration_sec": _safe_float(item.get("duration")),
                    "uploader": str(item.get("uploader") or item.get("channel") or ""),
                    "thumbnail_url": thumb,
                }
            )
        return {
            "is_playlist": True,
            "title": str(info.get("title") or "Playlist"),
            "uploader": str(info.get("uploader") or info.get("channel") or ""),
            "extractor": extractor,
            "extractor_key": extractor_key,
            "provider_badge": badge,
            "webpage_url": str(info.get("webpage_url") or url),
            "entries": entries,
            "entry_count": len(entries),
        }

    video_formats, audio_formats, muxed_formats = _simplify_formats(
        info.get("formats") or []
    )
    max_height = max(
        [f["height"] for f in video_formats] + [f["height"] for f in muxed_formats] + [0]
    )
    ladder = [h for h in [2160, 1440, 1080, 720, 480, 360] if h <= max_height]
    if not ladder and max_height > 0:
        ladder = [max_height]
    elif not ladder:
        ladder = [720, 480, 360]

    subtitles_out = []
    subs = info.get("subtitles") or {}
    for lang, items in subs.items():
        if lang == "live_chat":
            continue
        name = items[0].get("name", lang) if items and isinstance(items, list) else lang
        subtitles_out.append({"lang": lang, "name": str(name), "auto": False})

    chapters_out = []
    for ch in info.get("chapters") or []:
        chapters_out.append(
            {
                "title": str(ch.get("title") or "Chapter"),
                "start_time": _safe_float(ch.get("start_time")),
                "end_time": _safe_float(ch.get("end_time")),
            }
        )

    return {
        "is_playlist": False,
        "id": str(info.get("id") or ""),
        "title": str(info.get("title") or "Untitled Media"),
        "description": str(info.get("description") or ""),
        "uploader": str(info.get("uploader") or ""),
        "uploader_url": str(info.get("uploader_url") or ""),
        "channel": str(info.get("channel") or ""),
        "duration_sec": _safe_float(info.get("duration")),
        "thumbnail_url": info.get("thumbnail"),
        "extractor": extractor,
        "extractor_key": extractor_key,
        "provider_badge": badge,
        "webpage_url": str(info.get("webpage_url") or url),
        "tags": list(info.get("tags") or [])[:25],
        "chapters": chapters_out,
        "subtitles": subtitles_out[:30],
        "video_formats": video_formats,
        "audio_formats": audio_formats,
        "muxed_formats": muxed_formats,
        "recommended_abr_ladder": ladder,
    }


async def probe_url(
    url: str,
    cookie_path: Path | None = None,
    proxy_url: str = "",
    user_agent: str = "",
) -> dict[str, Any]:
    return await asyncio.to_thread(
        probe_url_sync, url, cookie_path, proxy_url, user_agent
    )


async def run_ffmpeg(
    args: list[str],
    cancel_event: threading.Event | None = None,
    threads: int = 0,
) -> tuple[int, str, str]:
    cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error"]
    if threads > 0:
        cmd.extend(["-threads", str(threads)])
    cmd.extend(args)

    proc = await asyncio.create_subprocess_exec(
        *cmd,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )

    async def _watch_cancel():
        while proc.returncode is None:
            if cancel_event and cancel_event.is_set():
                proc.terminate()
                try:
                    await asyncio.wait_for(proc.wait(), timeout=3.0)
                except asyncio.TimeoutError:
                    proc.kill()
                raise JobCancelledError("Cancelled during FFmpeg processing")
            await asyncio.sleep(0.25)

    watcher = asyncio.create_task(_watch_cancel()) if cancel_event else None
    try:
        stdout_b, stderr_b = await proc.communicate()
    finally:
        if watcher:
            watcher.cancel()
            try:
                await watcher
            except (asyncio.CancelledError, JobCancelledError):
                if cancel_event and cancel_event.is_set():
                    raise JobCancelledError("Cancelled during FFmpeg processing")

    return (
        proc.returncode or 0,
        stdout_b.decode("utf-8", errors="replace"),
        stderr_b.decode("utf-8", errors="replace"),
    )


async def ffprobe_media(file_path: Path) -> dict[str, Any]:
    cmd = [
        "ffprobe",
        "-v",
        "quiet",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        str(file_path),
    ]
    proc = await asyncio.create_subprocess_exec(
        *cmd,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    stdout_b, _ = await proc.communicate()
    if proc.returncode != 0:
        return {}
    try:
        return json.loads(stdout_b.decode("utf-8", errors="replace"))
    except json.JSONDecodeError:
        return {}


def _extract_video_audio_meta(probe_data: dict[str, Any]) -> dict[str, Any]:
    streams = probe_data.get("streams") or []
    fmt = probe_data.get("format") or {}
    vstream = next((s for s in streams if s.get("codec_type") == "video"), None)
    astream = next((s for s in streams if s.get("codec_type") == "audio"), None)

    fps = 0.0
    if vstream and vstream.get("avg_frame_rate") and "/" in str(vstream["avg_frame_rate"]):
        num, den = str(vstream["avg_frame_rate"]).split("/", 1)
        if _safe_float(den) > 0:
            fps = round(_safe_float(num) / _safe_float(den), 2)

    return {
        "duration_sec": _safe_float(fmt.get("duration")),
        "width": _safe_int(vstream.get("width")) if vstream else 0,
        "height": _safe_int(vstream.get("height")) if vstream else 0,
        "fps": fps,
        "vcodec": str(vstream.get("codec_name") or "") if vstream else "",
        "acodec": str(astream.get("codec_name") or "") if astream else "",
        "bitrate_kbps": _safe_int(_safe_float(fmt.get("bit_rate")) / 1000.0),
    }


def _rfc6381_video_codec(vstream: dict[str, Any] | None) -> str:
    if not vstream:
        return ""
    codec = str(vstream.get("codec_name") or "").lower()
    if codec == "h264":
        profile = str(vstream.get("profile") or "").lower()
        level = _safe_int(vstream.get("level"), 0)
        if level <= 0 or level > 62:
            w = _safe_int(vstream.get("width"))
            h = _safe_int(vstream.get("height"))
            pixels = w * h
            if pixels > 1920 * 1080:
                level = 51
            elif pixels >= 1280 * 720:
                level = 40
            else:
                level = 31
        profile_hex = "6400"
        if "baseline" in profile:
            profile_hex = "42e0"
        elif "main" in profile:
            profile_hex = "4d40"
        return f"avc1.{profile_hex}{level:02x}"
    if codec in {"vp9", "vp09"}:
        return "vp09.00.41.08"
    if codec in {"av1", "av01"}:
        return "av01.0.08M.08"
    if codec == "hevc":
        return "hvc1.1.6.L93.B0"
    return "avc1.640028"


def _compute_hls_dir_bandwidth(
    variant_dir: Path, duration_sec: float
) -> tuple[int, int, int]:
    """Return (total_bytes, avg_bitrate_bps, peak_bitrate_bps) from HLS segment files."""
    m4s_files = sorted(variant_dir.glob("seg_*.m4s"))
    if not m4s_files:
        m4s_files = sorted(variant_dir.glob("*.ts"))
    total_bytes = sum(p.stat().st_size for p in variant_dir.glob("*") if p.is_file())
    seg_bytes = sum(p.stat().st_size for p in m4s_files)
    if duration_sec <= 0:
        duration_sec = max(1.0, len(m4s_files) * 4.0)
    avg_bps = max(64000, int((seg_bytes * 8) / max(1.0, duration_sec)))
    # Estimate peak bitrate from largest segment assuming 4s target duration
    max_seg = max((p.stat().st_size for p in m4s_files), default=0)
    peak_bps = max(avg_bps, int((max_seg * 8) / 4.0))
    return total_bytes, avg_bps, peak_bps


def _parse_vtt_subtitles(staging_dir: Path, base_stem: str) -> list[dict]:
    subs_dir = staging_dir / "subs"
    subs_dir.mkdir(exist_ok=True)
    out: list[dict] = []
    for p in sorted(staging_dir.glob(f"{re.escape(base_stem)}.*.vtt")):
        # filename looks like media.<lang>.vtt
        parts = p.name.split(".")
        lang = parts[-2] if len(parts) >= 3 else "und"
        dest = subs_dir / f"{lang}.vtt"
        shutil.move(str(p), str(dest))
        out.append({"lang": lang, "label": lang.upper(), "file": f"subs/{lang}.vtt"})
    return out


@dataclass
class DownloadArtifact:
    title: str
    description: str
    uploader: str
    uploader_url: str
    channel: str
    source_url: str
    webpage_url: str
    extractor: str
    extractor_key: str
    provider_badge: str
    external_id: str
    media_type: str  # video | audio | abr
    duration_sec: float
    width: int
    height: int
    fps: float
    vcodec: str
    acodec: str
    staging_dir: Path
    primary_file: str
    download_file: str | None
    abr_master_file: str | None
    thumbnail_file: str | None
    subtitles: list[dict] = field(default_factory=list)
    chapters: list[dict] = field(default_factory=list)
    tags: list[str] = field(default_factory=list)
    tracks: list[dict] = field(default_factory=list)


def _select_best_native_h264_rungs(
    info: dict[str, Any], target_heights: list[int]
) -> tuple[dict[int, dict[str, Any]], dict[str, Any] | None]:
    formats = info.get("formats") or []
    h264_video: list[dict[str, Any]] = []
    any_video: list[dict[str, Any]] = []
    aac_audio: list[dict[str, Any]] = []
    any_audio: list[dict[str, Any]] = []

    for f in formats:
        vc = str(f.get("vcodec") or "none")
        ac = str(f.get("acodec") or "none")
        has_v = vc != "none" and not vc.startswith("images")
        has_a = ac != "none"
        if has_v and not has_a:
            any_video.append(f)
            if vc.startswith("avc1") or vc.startswith("h264"):
                h264_video.append(f)
        elif has_a and not has_v:
            any_audio.append(f)
            if ac.startswith("mp4a") or f.get("ext") == "m4a":
                aac_audio.append(f)

    chosen_audio = None
    if aac_audio:
        chosen_audio = max(aac_audio, key=lambda x: _safe_float(x.get("abr") or x.get("tbr")))
    elif any_audio:
        chosen_audio = max(any_audio, key=lambda x: _safe_float(x.get("abr") or x.get("tbr")))

    matched_rungs: dict[int, dict[str, Any]] = {}
    pool = h264_video if h264_video else []
    for h in target_heights:
        candidates = [
            f
            for f in pool
            if abs(_safe_int(f.get("height")) - h) <= max(16, int(h * 0.05))
        ]
        if candidates:
            best = max(candidates, key=lambda x: (_safe_float(x.get("fps")), _safe_float(x.get("tbr"))))
            matched_rungs[h] = best

    return matched_rungs, chosen_audio


async def build_abr_hls_package(
    abr_dir: Path,
    video_sources: list[tuple[int, Path, bool]],  # (height, source_path, can_copy_h264)
    audio_source: Path | None,
    duration_sec: float,
    cancel_event: threading.Event | None = None,
    threads: int = 0,
    progress_cb: Callable[[str, float], None] | None = None,
) -> tuple[str, list[dict]]:
    """Build multi-variant fMP4 HLS (master.m3u8 + separate bitrate variants + audio) using FFmpeg."""
    abr_dir.mkdir(parents=True, exist_ok=True)
    tracks: list[dict] = []

    has_audio = False
    audio_codec_rfc = ""
    audio_bitrate_bps = 128000

    total_steps = len(video_sources) + (1 if audio_source else 0)
    completed_steps = 0

    if audio_source and audio_source.exists():
        aprobe = await ffprobe_media(audio_source)
        astreams = [s for s in (aprobe.get("streams") or []) if s.get("codec_type") == "audio"]
        if astreams:
            has_audio = True
            acodec = str(astreams[0].get("codec_name") or "").lower()
            audio_dir = abr_dir / "audio"
            audio_dir.mkdir(parents=True, exist_ok=True)
            audio_args = ["-i", str(audio_source), "-vn"]
            if acodec == "aac":
                audio_args.extend(["-c:a", "copy"])
            else:
                audio_args.extend(["-c:a", "aac", "-b:a", "160k", "-ac", "2"])
            audio_args.extend(
                [
                    "-f",
                    "hls",
                    "-hls_time",
                    "4",
                    "-hls_playlist_type",
                    "vod",
                    "-hls_segment_type",
                    "fmp4",
                    "-hls_fmp4_init_filename",
                    "init.mp4",
                    "-hls_segment_filename",
                    str(audio_dir / "seg_%04d.m4s"),
                    str(audio_dir / "index.m3u8"),
                ]
            )
            rc, _, err = await run_ffmpeg(audio_args, cancel_event=cancel_event, threads=threads)
            if rc != 0:
                raise RuntimeError(f"FFmpeg audio HLS packaging failed: {err}")
            audio_codec_rfc = "mp4a.40.2"
            a_total, a_avg, _ = _compute_hls_dir_bandwidth(audio_dir, duration_sec)
            audio_bitrate_bps = a_avg
            tracks.append(
                {
                    "track_type": "audio",
                    "label": "Audio AAC",
                    "height": None,
                    "width": None,
                    "fps": None,
                    "bitrate_kbps": max(64, a_avg // 1000),
                    "vcodec": "",
                    "acodec": "aac",
                    "file_path": "abr/audio/index.m3u8",
                    "size_bytes": a_total,
                }
            )
            completed_steps += 1
            if progress_cb:
                progress_cb("Packaging audio stream", (completed_steps / max(1, total_steps)) * 100.0)

    variant_entries: list[dict] = []
    # Deduplicate heights descending
    seen_heights: set[int] = set()
    ordered_sources = sorted(video_sources, key=lambda x: x[0], reverse=True)

    for target_h, src_path, can_copy in ordered_sources:
        if target_h in seen_heights or not src_path.exists():
            continue
        seen_heights.add(target_h)

        vprobe = await ffprobe_media(src_path)
        vmeta = _extract_video_audio_meta(vprobe)
        src_w = vmeta["width"] or target_h
        src_h = vmeta["height"] or target_h
        is_portrait = src_w < src_h
        src_tier = min(src_w, src_h) if is_portrait else src_h
        vstream = next(
            (s for s in (vprobe.get("streams") or []) if s.get("codec_type") == "video"),
            None,
        )
        vcodec_name = str(vstream.get("codec_name") or "").lower() if vstream else ""

        vdir = abr_dir / f"v{target_h}"
        vdir.mkdir(parents=True, exist_ok=True)

        can_stream_copy = can_copy and vcodec_name == "h264" and abs(src_tier - target_h) <= 24
        v_args = ["-i", str(src_path), "-an"]
        if can_stream_copy:
            v_args.extend(["-c:v", "copy"])
        else:
            target_kbps = TARGET_BITRATE_BY_HEIGHT.get(
                target_h, max(400, int(target_h * 2.5))
            )
            maxrate = int(target_kbps * 1.35)
            bufsize = int(target_kbps * 2.0)
            scale_expr = (
                f"scale={target_h}:-2:flags=lanczos"
                if is_portrait
                else f"scale=-2:{target_h}:flags=lanczos"
            )
            v_args.extend(
                [
                    "-c:v",
                    "libx264",
                    "-preset",
                    "veryfast",
                    "-profile:v",
                    "high",
                    "-pix_fmt",
                    "yuv420p",
                    "-vf",
                    scale_expr,
                    "-b:v",
                    f"{target_kbps}k",
                    "-maxrate",
                    f"{maxrate}k",
                    "-bufsize",
                    f"{bufsize}k",
                    "-g",
                    "48",
                    "-keyint_min",
                    "48",
                    "-sc_threshold",
                    "0",
                ]
            )

        v_args.extend(
            [
                "-f",
                "hls",
                "-hls_time",
                "4",
                "-hls_playlist_type",
                "vod",
                "-hls_flags",
                "independent_segments",
                "-hls_segment_type",
                "fmp4",
                "-hls_fmp4_init_filename",
                "init.mp4",
                "-hls_segment_filename",
                str(vdir / "seg_%04d.m4s"),
                str(vdir / "index.m3u8"),
            ]
        )
        rc, _, err = await run_ffmpeg(v_args, cancel_event=cancel_event, threads=threads)
        if rc != 0:
            raise RuntimeError(f"FFmpeg ABR variant {target_h}p failed: {err}")

        # Probe init.mp4 + seg_0000 for exact rendered resolution & RFC codec
        seg_probe = await ffprobe_media(vdir / "init.mp4")
        seg_vstream = next(
            (s for s in (seg_probe.get("streams") or []) if s.get("codec_type") == "video"),
            vstream,
        )
        # Prefer source stream's real H.264 level/profile if init.mp4 reports level=-99
        codec_stream = dict(seg_vstream or vstream or {})
        if _safe_int(codec_stream.get("level"), 0) <= 0 and vstream:
            if _safe_int(vstream.get("level"), 0) > 0:
                codec_stream["level"] = vstream["level"]
            if vstream.get("profile") and not codec_stream.get("profile"):
                codec_stream["profile"] = vstream["profile"]
        out_w = _safe_int(seg_vstream.get("width") if seg_vstream else 0) or int(
            round(target_h * 16 / 9)
        )
        out_h = _safe_int(seg_vstream.get("height") if seg_vstream else 0) or target_h
        if out_w % 2 == 1:
            out_w += 1
        fps = vmeta["fps"] or 30.0
        v_rfc = _rfc6381_video_codec(codec_stream)
        v_total, v_avg_bps, v_peak_bps = _compute_hls_dir_bandwidth(vdir, duration_sec)
        combined_avg = v_avg_bps + (audio_bitrate_bps if has_audio else 0)
        combined_peak = v_peak_bps + (audio_bitrate_bps if has_audio else 0)

        label = f"{target_h}p"
        if fps >= 48:
            label = f"{target_h}p{int(round(fps))}"

        variant_entries.append(
            {
                "height": out_h,
                "width": out_w,
                "fps": fps,
                "label": label,
                "avg_bps": combined_avg,
                "peak_bps": combined_peak,
                "codecs": f"{v_rfc},{audio_codec_rfc}" if has_audio else v_rfc,
                "uri": f"v{target_h}/index.m3u8",
                "size_bytes": v_total,
            }
        )
        tracks.append(
            {
                "track_type": "abr_variant",
                "label": label,
                "height": out_h,
                "width": out_w,
                "fps": fps,
                "bitrate_kbps": max(100, combined_avg // 1000),
                "vcodec": "h264" if not can_stream_copy else vcodec_name or "h264",
                "acodec": "aac" if has_audio else "",
                "file_path": f"abr/v{target_h}/index.m3u8",
                "size_bytes": v_total,
            }
        )
        completed_steps += 1
        if progress_cb:
            progress_cb(
                f"Packaged {label} ABR rung",
                (completed_steps / max(1, total_steps)) * 100.0,
            )

    if not variant_entries:
        raise RuntimeError("ABR packaging produced zero playable variants")

    variant_entries.sort(key=lambda x: x["peak_bps"], reverse=True)

    master_lines = [
        "#EXTM3U",
        "#EXT-X-VERSION:6",
        "#EXT-X-INDEPENDENT-SEGMENTS",
    ]
    if has_audio:
        master_lines.append(
            '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Default Audio",DEFAULT=YES,AUTOSELECT=YES,URI="audio/index.m3u8"'
        )
    for var in variant_entries:
        audio_attr = ',AUDIO="audio"' if has_audio else ""
        master_lines.append(
            f'#EXT-X-STREAM-INF:BANDWIDTH={var["peak_bps"]},AVERAGE-BANDWIDTH={var["avg_bps"]},'
            f'RESOLUTION={var["width"]}x{var["height"]},FRAME-RATE={var["fps"]:.3f},'
            f'CODECS="{var["codecs"]}"{audio_attr}'
        )
        master_lines.append(var["uri"])

    master_path = abr_dir / "master.m3u8"
    master_path.write_text("\n".join(master_lines) + "\n", encoding="utf-8")
    return "abr/master.m3u8", tracks


async def execute_download_job(
    url: str,
    mode: str,
    options: dict[str, Any],
    staging_dir: Path,
    cookie_path: Path | None,
    proxy_url: str,
    user_agent: str,
    ffmpeg_threads: int,
    cancel_event: threading.Event,
    on_progress: Callable[[str, str, float, int | None, int | None, int | None, int | None], None],
) -> DownloadArtifact:
    """Download media from yt-dlp and prepare single file, audio, or ABR HLS package in staging_dir."""
    staging_dir.mkdir(parents=True, exist_ok=True)
    loop = asyncio.get_running_loop()

    def _emit(
        status: str,
        detail: str,
        progress: float,
        speed: int | None = None,
        eta: int | None = None,
        downloaded: int | None = None,
        total: int | None = None,
    ) -> None:
        loop.call_soon_threadsafe(
            on_progress, status, detail, progress, speed, eta, downloaded, total
        )

    def _make_hook(stage_label: str, scale_start: float, scale_span: float):
        def _hook(d: dict[str, Any]) -> None:
            if cancel_event.is_set():
                raise JobCancelledError("Download cancelled by user")
            st = d.get("status")
            if st == "downloading":
                total = d.get("total_bytes") or d.get("total_bytes_estimate") or 0
                dl = d.get("downloaded_bytes") or 0
                frac = (dl / total) if total else 0.0
                pct = min(99.9, scale_start + frac * scale_span)
                _emit(
                    "downloading",
                    stage_label,
                    pct,
                    _safe_int(d.get("speed")) or None,
                    _safe_int(d.get("eta")) or None,
                    _safe_int(dl) or None,
                    _safe_int(total) or None,
                )
            elif st == "finished":
                _emit(
                    "downloading",
                    f"Finished {stage_label}",
                    min(99.9, scale_start + scale_span),
                    None,
                    0,
                    None,
                    None,
                )

        return _hook

    _emit("probing", "Extracting media metadata & formats", 2.0)

    def _extract_meta_sync() -> dict[str, Any]:
        opts = _build_base_ydl_opts(cookie_path, proxy_url, user_agent)
        opts["noplaylist"] = True
        opts["skip_download"] = True
        with yt_dlp.YoutubeDL(opts) as ydl:
            info = ydl.extract_info(url, download=False)
        if not info:
            raise RuntimeError("Could not extract metadata")
        if info.get("_type") == "playlist" and info.get("entries"):
            entries = [e for e in info["entries"] if e]
            if not entries:
                raise RuntimeError("Playlist has no playable entries")
            info = entries[0]
        return info

    info = await asyncio.to_thread(_extract_meta_sync)
    if cancel_event.is_set():
        raise JobCancelledError("Cancelled before download")

    title = str(info.get("title") or "Untitled Media")
    description = str(info.get("description") or "")
    uploader = str(info.get("uploader") or "")
    uploader_url = str(info.get("uploader_url") or "")
    channel = str(info.get("channel") or "")
    webpage_url = str(info.get("webpage_url") or url)
    extractor = str(info.get("extractor") or info.get("ie_key") or "generic")
    extractor_key = str(info.get("extractor_key") or extractor)
    badge = provider_badge_for_extractor(extractor)
    external_id = str(info.get("id") or "")
    duration_sec = _safe_float(info.get("duration"))
    tags = [str(t) for t in (info.get("tags") or [])[:25]]
    chapters = [
        {
            "title": str(c.get("title") or "Chapter"),
            "start_time": _safe_float(c.get("start_time")),
            "end_time": _safe_float(c.get("end_time")),
        }
        for c in (info.get("chapters") or [])
    ]

    embed_subs = bool(options.get("embed_subtitles", True))
    embed_chapters = bool(options.get("embed_chapters", True))
    sponsorblock = bool(options.get("sponsorblock", False))
    trim_start = str(options.get("trim_start") or "").strip()
    trim_end = str(options.get("trim_end") or "").strip()
    download_ranges = None
    if trim_start or trim_end:
        start_s = trim_start or "0"
        end_s = trim_end or "inf"
        download_ranges = f"*{start_s}-{end_s}"

    def _download_single_ytdlp(
        format_spec: str,
        out_tmpl: str,
        stage_label: str,
        scale_start: float,
        scale_span: float,
        extra_opts: dict[str, Any] | None = None,
    ) -> list[Path]:
        opts = _build_base_ydl_opts(cookie_path, proxy_url, user_agent)
        opts["noplaylist"] = True
        opts["format"] = format_spec
        opts["outtmpl"] = out_tmpl
        opts["progress_hooks"] = [_make_hook(stage_label, scale_start, scale_span)]
        if download_ranges:
            from yt_dlp.utils import parse_duration

            st_sec = parse_duration(trim_start) if trim_start else 0.0
            en_sec = parse_duration(trim_end) if trim_end else float("inf")
            opts["download_ranges"] = yt_dlp.utils.download_range_func(
                None, [(st_sec or 0.0, en_sec if en_sec is not None else float("inf"))]
            )
            opts["force_keyframes_at_cuts"] = True
        if extra_opts:
            opts.update(extra_opts)

        with yt_dlp.YoutubeDL(opts) as ydl:
            ydl.download([webpage_url])
        return []

    # Shared sidecar download: thumbnail + subtitles
    sidecar_opts: dict[str, Any] = {
        "writethumbnail": True,
        "writesubtitles": embed_subs,
        "writeautomaticsub": False,
        "subtitlesformat": "vtt/srt/best",
        "postprocessors": [
            {"key": "FFmpegThumbnailsConvertor", "format": "webp"},
        ],
    }
    if embed_subs:
        sidecar_opts["postprocessors"].append(
            {"key": "FFmpegSubtitlesConvertor", "format": "vtt"}
        )

    if mode == "audio":
        audio_fmt = str(options.get("audio_format") or "m4a")
        if audio_fmt not in {"m4a", "mp3", "opus"}:
            audio_fmt = "m4a"
        _emit("downloading", f"Downloading audio ({audio_fmt.upper()})", 8.0)

        pps = list(sidecar_opts["postprocessors"]) + [
            {
                "key": "FFmpegExtractAudio",
                "preferredcodec": audio_fmt,
                "preferredquality": "192",
            },
            {"key": "FFmpegMetadata"},
        ]
        if audio_fmt in {"m4a", "mp3"}:
            pps.append({"key": "EmbedThumbnail"})

        extra = {
            **sidecar_opts,
            "postprocessors": pps,
        }
        fmt = str(options.get("format_id") or "bestaudio/best")
        await asyncio.to_thread(
            _download_single_ytdlp,
            fmt,
            str(staging_dir / "audio.%(ext)s"),
            "Audio stream",
            10.0,
            75.0,
            extra,
        )

        audio_candidates = [
            p
            for p in staging_dir.glob("audio.*")
            if p.suffix.lower() in {".m4a", ".mp3", ".opus", ".ogg", ".webm"}
        ]
        if not audio_candidates:
            raise RuntimeError("Audio download did not produce an output file")
        main_audio = audio_candidates[0]
        thumb_path = next(
            (p.name for p in staging_dir.glob("audio.*") if p.suffix.lower() in {".webp", ".jpg", ".png"}),
            None,
        )
        if thumb_path:
            new_thumb = staging_dir / f"thumb{Path(thumb_path).suffix.lower()}"
            (staging_dir / thumb_path).rename(new_thumb)
            thumb_path = new_thumb.name

        aprobe = await ffprobe_media(main_audio)
        ameta = _extract_video_audio_meta(aprobe)
        subs = _parse_vtt_subtitles(staging_dir, "audio")
        return DownloadArtifact(
            title=title,
            description=description,
            uploader=uploader,
            uploader_url=uploader_url,
            channel=channel,
            source_url=url,
            webpage_url=webpage_url,
            extractor=extractor,
            extractor_key=extractor_key,
            provider_badge=badge,
            external_id=external_id,
            media_type="audio",
            duration_sec=ameta["duration_sec"] or duration_sec,
            width=0,
            height=0,
            fps=0.0,
            vcodec="",
            acodec=ameta["acodec"] or audio_fmt,
            staging_dir=staging_dir,
            primary_file=main_audio.name,
            download_file=main_audio.name,
            abr_master_file=None,
            thumbnail_file=thumb_path,
            subtitles=subs,
            chapters=chapters,
            tags=tags,
            tracks=[
                {
                    "track_type": "audio",
                    "label": audio_fmt.upper(),
                    "height": None,
                    "width": None,
                    "fps": None,
                    "bitrate_kbps": ameta["bitrate_kbps"] or 192,
                    "vcodec": "",
                    "acodec": ameta["acodec"] or audio_fmt,
                    "file_path": main_audio.name,
                    "size_bytes": main_audio.stat().st_size,
                }
            ],
        )

    if mode == "single":
        container = str(options.get("container") or "mp4")
        if container not in {"mp4", "mkv", "webm"}:
            container = "mp4"
        fmt_id = str(options.get("format_id") or "").strip()
        if not fmt_id:
            if container == "mp4":
                fmt_id = "bestvideo[vcodec^=avc1]+bestaudio[ext=m4a]/bestvideo+bestaudio/best"
            else:
                fmt_id = "bestvideo+bestaudio/best"

        pps = list(sidecar_opts["postprocessors"])
        if embed_chapters:
            pps.append({"key": "FFmpegMetadata", "add_chapters": True})
        if sponsorblock:
            pps.append(
                {
                    "key": "SponsorBlock",
                    "categories": ["sponsor", "selfpromo", "interaction"],
                }
            )
            pps.append(
                {
                    "key": "ModifyChapters",
                    "remove_sponsor_segments": ["sponsor", "selfpromo"],
                }
            )

        extra = {
            **sidecar_opts,
            "merge_output_format": container,
            "postprocessors": pps,
        }
        await asyncio.to_thread(
            _download_single_ytdlp,
            fmt_id,
            str(staging_dir / "media.%(ext)s"),
            "Video & audio streams",
            10.0,
            75.0,
            extra,
        )

        media_candidates = [
            p
            for p in staging_dir.glob("media.*")
            if p.suffix.lower() in {".mp4", ".mkv", ".webm", ".mov"}
        ]
        if not media_candidates:
            raise RuntimeError("Video download did not produce an output file")
        main_file = media_candidates[0]

        thumb_file = next(
            (p for p in staging_dir.glob("media.*") if p.suffix.lower() in {".webp", ".jpg", ".png"}),
            None,
        )
        thumb_name = None
        if thumb_file:
            new_thumb = staging_dir / f"thumb{thumb_file.suffix.lower()}"
            thumb_file.rename(new_thumb)
            thumb_name = new_thumb.name

        subs = _parse_vtt_subtitles(staging_dir, "media")
        vprobe = await ffprobe_media(main_file)
        vmeta = _extract_video_audio_meta(vprobe)
        return DownloadArtifact(
            title=title,
            description=description,
            uploader=uploader,
            uploader_url=uploader_url,
            channel=channel,
            source_url=url,
            webpage_url=webpage_url,
            extractor=extractor,
            extractor_key=extractor_key,
            provider_badge=badge,
            external_id=external_id,
            media_type="video",
            duration_sec=vmeta["duration_sec"] or duration_sec,
            width=vmeta["width"],
            height=vmeta["height"],
            fps=vmeta["fps"],
            vcodec=vmeta["vcodec"],
            acodec=vmeta["acodec"],
            staging_dir=staging_dir,
            primary_file=main_file.name,
            download_file=main_file.name,
            abr_master_file=None,
            thumbnail_file=thumb_name,
            subtitles=subs,
            chapters=chapters,
            tags=tags,
            tracks=[
                {
                    "track_type": "muxed",
                    "label": f"{vmeta['height']}p" if vmeta["height"] else "Video",
                    "height": vmeta["height"] or None,
                    "width": vmeta["width"] or None,
                    "fps": vmeta["fps"] or None,
                    "bitrate_kbps": vmeta["bitrate_kbps"],
                    "vcodec": vmeta["vcodec"],
                    "acodec": vmeta["acodec"],
                    "file_path": main_file.name,
                    "size_bytes": main_file.stat().st_size,
                }
            ],
        )

    # =========================================================================
    # ABR Mode: Multi-bitrate adaptive streaming package (YouTube-style ABR!)
    # =========================================================================
    raw_ladder = options.get("abr_ladder") or DEFAULT_LADDER
    requested_ladder = sorted(
        {int(h) for h in raw_ladder if str(h).isdigit() and 144 <= int(h) <= 4320},
        reverse=True,
    )
    if not requested_ladder:
        requested_ladder = list(DEFAULT_LADDER)

    all_formats = info.get("formats") or []
    source_tiers = []
    for f in all_formats:
        fh = _safe_int(f.get("height"))
        fw = _safe_int(f.get("width"))
        if fh > 0:
            source_tiers.append(min(fw, fh) if (fw > 0 and fw < fh) else fh)
    max_source_h = max(source_tiers or [720])
    effective_ladder = [h for h in requested_ladder if h <= max_source_h]
    if not effective_ladder:
        effective_ladder = [max_source_h]
    elif max_source_h not in effective_ladder and max_source_h <= max(requested_ladder):
        effective_ladder.insert(0, max_source_h)

    raw_dir = staging_dir / "_raw"
    raw_dir.mkdir(parents=True, exist_ok=True)

    matched_h264, chosen_audio = _select_best_native_h264_rungs(info, effective_ladder)
    video_sources: list[tuple[int, Path, bool]] = []
    audio_path: Path | None = None

    # Fetch thumbnail & subtitles cleanly
    def _fetch_sidecars_sync():
        opts = _build_base_ydl_opts(cookie_path, proxy_url, user_agent)
        opts.update(sidecar_opts)
        opts["noplaylist"] = True
        opts["skip_download"] = True
        opts["outtmpl"] = str(staging_dir / "media.%(ext)s")
        with yt_dlp.YoutubeDL(opts) as ydl:
            ydl.download([webpage_url])

    try:
        await asyncio.to_thread(_fetch_sidecars_sync)
    except Exception as exc:
        logger.warning("Sidecar fetch failed cleanly: %s", exc)

    thumb_file = next(
        (p for p in staging_dir.glob("media.*") if p.suffix.lower() in {".webp", ".jpg", ".png"}),
        None,
    )
    thumb_name = None
    if thumb_file:
        new_thumb = staging_dir / f"thumb{thumb_file.suffix.lower()}"
        thumb_file.rename(new_thumb)
        thumb_name = new_thumb.name
    subs = _parse_vtt_subtitles(staging_dir, "media")

    # Download separate native H.264 rungs when available, or download master source once for transcode
    if len(matched_h264) >= 1 and chosen_audio is not None:
        total_dl_items = len(matched_h264) + 1
        span = 50.0 / total_dl_items
        cur = 10.0

        # Download audio once
        afmt = str(chosen_audio["format_id"])
        await asyncio.to_thread(
            _download_single_ytdlp,
            afmt,
            str(raw_dir / "audio.%(ext)s"),
            "Audio track",
            cur,
            span,
            None,
        )
        audio_path = next(raw_dir.glob("audio.*"), None)
        cur += span

        for h in sorted(matched_h264.keys(), reverse=True):
            vfmt = str(matched_h264[h]["format_id"])
            await asyncio.to_thread(
                _download_single_ytdlp,
                vfmt,
                str(raw_dir / f"v{h}.%(ext)s"),
                f"{h}p video bitrate",
                cur,
                span,
                None,
            )
            vfile = next(raw_dir.glob(f"v{h}.*"), None)
            if vfile:
                video_sources.append((h, vfile, True))
            cur += span

        # Any missing ladder rungs (e.g. site didn't have 480p H264) can be scaled from highest downloaded rung
        if video_sources:
            top_h, top_file, _ = video_sources[0]
            for h in effective_ladder:
                if h not in {x[0] for x in video_sources} and h < top_h:
                    video_sources.append((h, top_file, False))
    else:
        # Provider (e.g. TikTok/IG/X or VP9-only) doesn't expose multiple H264 DASH rungs; download highest master once
        await asyncio.to_thread(
            _download_single_ytdlp,
            "bestvideo+bestaudio/best",
            str(raw_dir / "source.%(ext)s"),
            "Master source",
            10.0,
            45.0,
            {"merge_output_format": "mp4"},
        )
        src_file = next(raw_dir.glob("source.*"), None)
        if not src_file:
            raise RuntimeError("Could not download master source for ABR packaging")
        audio_path = src_file
        for h in effective_ladder:
            video_sources.append((h, src_file, False))

    # Optional flat MP4 alongside ABR for one-tap raw download
    download_mp4_name: str | None = None
    if bool(options.get("keep_flat_mp4", True)) and video_sources:
        _, best_v_path, _ = max(video_sources, key=lambda x: x[0])
        flat_out = staging_dir / "video.mp4"
        if audio_path and audio_path != best_v_path:
            rc, _, err = await run_ffmpeg(
                [
                    "-i",
                    str(best_v_path),
                    "-i",
                    str(audio_path),
                    "-c",
                    "copy",
                    "-movflags",
                    "+faststart",
                    str(flat_out),
                ],
                cancel_event=cancel_event,
                threads=ffmpeg_threads,
            )
            if rc == 0 and flat_out.exists():
                download_mp4_name = flat_out.name
        else:
            # Transmux or copy single master source
            rc, _, _ = await run_ffmpeg(
                ["-i", str(best_v_path), "-c", "copy", "-movflags", "+faststart", str(flat_out)],
                cancel_event=cancel_event,
                threads=ffmpeg_threads,
            )
            if rc == 0 and flat_out.exists():
                download_mp4_name = flat_out.name

    _emit("transcoding_abr", "Building adaptive HLS multi-bitrate package", 62.0)

    def _abr_progress(detail: str, sub_pct: float) -> None:
        _emit("transcoding_abr", detail, 62.0 + (sub_pct * 0.30))

    master_rel, tracks = await build_abr_hls_package(
        abr_dir=staging_dir / "abr",
        video_sources=video_sources,
        audio_source=audio_path,
        duration_sec=duration_sec,
        cancel_event=cancel_event,
        threads=ffmpeg_threads,
        progress_cb=_abr_progress,
    )

    # Clean up temporary raw files before importing directory to storage
    shutil.rmtree(raw_dir, ignore_errors=True)

    # Top track metadata
    video_tracks = [t for t in tracks if t["track_type"] == "abr_variant"]
    top_track = max(video_tracks, key=lambda t: t["height"] or 0)
    top_init = staging_dir / "abr" / f"v{top_track['height']}" / "init.mp4"
    probe_top = await ffprobe_media(top_init) if top_init.exists() else {}
    top_meta = _extract_video_audio_meta(probe_top)

    return DownloadArtifact(
        title=title,
        description=description,
        uploader=uploader,
        uploader_url=uploader_url,
        channel=channel,
        source_url=url,
        webpage_url=webpage_url,
        extractor=extractor,
        extractor_key=extractor_key,
        provider_badge=badge,
        external_id=external_id,
        media_type="abr",
        duration_sec=duration_sec or top_meta["duration_sec"],
        width=top_track["width"] or top_meta["width"],
        height=top_track["height"] or top_meta["height"],
        fps=top_track["fps"] or top_meta["fps"],
        vcodec=top_track["vcodec"] or "h264",
        acodec="aac" if any(t["track_type"] == "audio" for t in tracks) else "",
        staging_dir=staging_dir,
        primary_file=master_rel,
        download_file=download_mp4_name,
        abr_master_file=master_rel,
        thumbnail_file=thumb_name,
        subtitles=subs,
        chapters=chapters,
        tags=tags,
        tracks=tracks,
    )
