import Hls from "hls.js";
import {
  Activity,
  Check,
  Download,
  FileUp,
  Gauge,
  Loader2,
  Maximize2,
  Music,
  Pause,
  PictureInPicture2,
  Play,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Subtitles,
  Volume2,
  VolumeX,
} from "lucide-react";
import { ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import { apiFetch } from "../lib/api";
import { formatBitrate, formatDuration } from "../lib/formatters";
import { findActiveCueLines, parseSubtitles, SubtitleCue } from "../lib/subtitles";

interface AbrTrackHint {
  label: string;
  height: number | null;
  bitrate_kbps: number;
  track_type?: string;
}

export interface SubtitleTrack {
  lang: string;
  label: string;
  url: string;
  auto?: boolean;
  isLocal?: boolean;
}

interface ChapterItem {
  title: string;
  start_time: number;
  end_time: number;
}

interface AbrPlayerProps {
  mediaId?: string;
  title: string;
  artist?: string;
  mediaType: "video" | "audio" | "abr";
  streamUrl: string;
  abrUrl?: string | null;
  posterUrl?: string | null;
  subtitles?: SubtitleTrack[];
  chapters?: ChapterItem[];
  tracks?: AbrTrackHint[];
  onSubtitlesSynced?: () => void;
}

interface HlsLevelInfo {
  index: number;
  height: number;
  bitrate: number;
  label: string;
}

type SubSize = "sm" | "md" | "lg" | "xl";
type SubBg = "box" | "dim" | "outline";
type SubPos = "low" | "mid" | "top";

const SUB_PREF_LANG_KEY = "ytdlhost:sub_lang";
const SUB_PREF_STYLE_KEY = "ytdlhost:sub_style";

const BANDWIDTH_PROFILES = [
  { id: "auto", label: "Auto (Measured)", capBps: 0 },
  { id: "4g", label: "4G Sim · 3 Mbps", capBps: 3_000_000 },
  { id: "3g", label: "3G Sim · 1.2 Mbps", capBps: 1_200_000 },
  { id: "saver", label: "Save Data · 650 Kbps", capBps: 650_000 },
];

const SUB_SIZE_CLASSES: Record<SubSize, string> = {
  sm: "text-xs sm:text-sm",
  md: "text-sm sm:text-base",
  lg: "text-base sm:text-lg",
  xl: "text-lg sm:text-2xl",
};

const SUB_POS_CLASSES: Record<SubPos, string> = {
  low: "bottom-3 sm:bottom-5",
  mid: "bottom-12 sm:bottom-16",
  top: "top-3 sm:top-5",
};

function loadSavedSubStyle(): { size: SubSize; bg: SubBg; pos: SubPos } {
  try {
    const raw = localStorage.getItem(SUB_PREF_STYLE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        size: ["sm", "md", "lg", "xl"].includes(parsed.size) ? parsed.size : "md",
        bg: ["box", "dim", "outline"].includes(parsed.bg) ? parsed.bg : "box",
        pos: ["low", "mid", "top"].includes(parsed.pos) ? parsed.pos : "low",
      };
    }
  } catch {
    // ignore storage errors
  }
  return { size: "md", bg: "box", pos: "low" };
}

export function AbrPlayer({
  mediaId,
  title,
  artist,
  mediaType,
  streamUrl,
  abrUrl,
  posterUrl,
  subtitles = [],
  chapters = [],
  tracks = [],
  onSubtitlesSynced,
}: AbrPlayerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const localSubInputRef = useRef<HTMLInputElement | null>(null);
  const autoSyncedMediaIdRef = useRef<string | null>(null);

  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);

  const [levels, setLevels] = useState<HlsLevelInfo[]>([]);
  const [selectedLevel, setSelectedLevel] = useState<number>(-1); // -1 = Auto ABR
  const [activeLevel, setActiveLevel] = useState<number>(-1);
  const [bwProfile, setBwProfile] = useState<string>("auto");
  const [showControlsMenu, setShowControlsMenu] = useState(false);
  const [showSubsMenu, setShowSubsMenu] = useState(false);
  const [showStats, setShowStats] = useState(false);
  const [playbackError, setPlaybackError] = useState<string>("");

  // Subtitles state
  const [syncedSubs, setSyncedSubs] = useState<SubtitleTrack[]>([]);
  const [localSubs, setLocalSubs] = useState<SubtitleTrack[]>([]);
  const [localCueMap, setLocalCueMap] = useState<Record<string, SubtitleCue[]>>({});
  const [activeSubLang, setActiveSubLang] = useState<string>("off");
  const [lastActiveSubLang, setLastActiveSubLang] = useState<string>("");
  const [subSearch, setSubSearch] = useState("");
  const [cues, setCues] = useState<SubtitleCue[]>([]);
  const [loadingSubCues, setLoadingSubCues] = useState(false);
  const [syncingEmbedded, setSyncingEmbedded] = useState(false);
  const [subOffsetSec, setSubOffsetSec] = useState<number>(0);
  const [subStyle, setSubStyle] = useState<{ size: SubSize; bg: SubBg; pos: SubPos }>(
    loadSavedSubStyle
  );

  const [stats, setStats] = useState({
    bandwidthMbps: 0,
    bufferSec: 0,
    currentBitrateKbps: 0,
    resolution: "",
    codec: "",
  });

  // Merge prop subtitles, synced embedded container subtitles, and user-loaded local files
  const allSubtitles = useMemo(() => {
    const byLang = new Map<string, SubtitleTrack>();
    for (const s of subtitles) {
      byLang.set(s.lang, s);
    }
    for (const s of syncedSubs) {
      if (!byLang.has(s.lang)) byLang.set(s.lang, s);
    }
    for (const s of localSubs) {
      byLang.set(s.lang, s);
    }
    return Array.from(byLang.values()).sort((a, b) => {
      if (Boolean(a.isLocal) !== Boolean(b.isLocal)) return a.isLocal ? -1 : 1;
      if (Boolean(a.auto) !== Boolean(b.auto)) return a.auto ? 1 : -1;
      return a.label.localeCompare(b.label);
    });
  }, [subtitles, syncedSubs, localSubs]);

  const filteredSubtitles = useMemo(() => {
    const q = subSearch.trim().toLowerCase();
    if (!q) return allSubtitles;
    return allSubtitles.filter(
      (s) =>
        s.label.toLowerCase().includes(q) ||
        s.lang.toLowerCase().includes(q)
    );
  }, [allSubtitles, subSearch]);

  // Reset per-media transient subtitle state when stream changes
  useEffect(() => {
    setSyncedSubs([]);
    setLocalSubs([]);
    setLocalCueMap({});
    setSubSearch("");
    setSubOffsetSec(0);
    setShowSubsMenu(false);
    setShowControlsMenu(false);
  }, [streamUrl, abrUrl, mediaId]);

  // Auto-select user's remembered preferred subtitle language when available
  useEffect(() => {
    if (allSubtitles.length === 0) {
      setActiveSubLang("off");
      return;
    }
    if (activeSubLang !== "off" && allSubtitles.some((s) => s.lang === activeSubLang)) {
      return;
    }
    try {
      const saved = localStorage.getItem(SUB_PREF_LANG_KEY);
      if (saved && saved !== "off") {
        const exact = allSubtitles.find((s) => s.lang === saved);
        const baseMatch =
          exact ||
          allSubtitles.find(
            (s) => s.lang.split(/[-_]/)[0].toLowerCase() === saved.split(/[-_]/)[0].toLowerCase()
          );
        if (baseMatch) {
          setActiveSubLang(baseMatch.lang);
          setLastActiveSubLang(baseMatch.lang);
          return;
        }
      }
    } catch {
      // ignore storage errors
    }
    setActiveSubLang("off");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allSubtitles]);

  // Auto-check container metadata for embedded subtitles on existing videos with 0 listed sidecars
  useEffect(() => {
    if (
      !mediaId ||
      mediaType === "audio" ||
      subtitles.length > 0 ||
      autoSyncedMediaIdRef.current === mediaId
    ) {
      return;
    }
    autoSyncedMediaIdRef.current = mediaId;
    void handleSyncEmbeddedSubtitles(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mediaId, mediaType, subtitles.length]);

  const handleSyncEmbeddedSubtitles = async (silent = false) => {
    if (!mediaId || syncingEmbedded) return;
    if (!silent) setSyncingEmbedded(true);
    try {
      const res = await apiFetch<{
        subtitles: Array<{ lang: string; label: string; file: string; auto?: boolean }>;
      }>(`/api/media/${mediaId}/subtitles/sync`, { method: "POST" });
      if (res.subtitles && res.subtitles.length > 0) {
        const mapped: SubtitleTrack[] = res.subtitles.map((s) => ({
          lang: s.lang,
          label: s.label,
          auto: s.auto,
          url: `/api/media/${mediaId}/subtitles/${s.file.split("/").pop()}`,
        }));
        setSyncedSubs(mapped);
        onSubtitlesSynced?.();
      }
    } catch {
      // ignore silent probe errors
    } finally {
      if (!silent) setSyncingEmbedded(false);
    }
  };

  // Persist subtitle appearance settings
  useEffect(() => {
    try {
      localStorage.setItem(SUB_PREF_STYLE_KEY, JSON.stringify(subStyle));
    } catch {
      // ignore
    }
  }, [subStyle]);

  // Load cues whenever activeSubLang changes
  useEffect(() => {
    if (activeSubLang === "off") {
      setCues([]);
      setLoadingSubCues(false);
      return;
    }

    const track = allSubtitles.find((s) => s.lang === activeSubLang);
    if (!track) {
      setCues([]);
      return;
    }

    if (track.isLocal && localCueMap[track.lang]) {
      setCues(localCueMap[track.lang]);
      setLoadingSubCues(false);
      return;
    }

    let cancelled = false;
    setLoadingSubCues(true);
    fetch(track.url, { credentials: "include" })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.text();
      })
      .then((text) => {
        if (cancelled) return;
        setCues(parseSubtitles(text));
      })
      .catch(() => {
        if (!cancelled) setCues([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingSubCues(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeSubLang, allSubtitles, localCueMap]);

  // Keep native <video> textTracks disabled so browser/hls.js never double-renders captions
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    const disableNativeTracks = () => {
      const nativeVideoFullscreen = document.fullscreenElement === el;
      for (let i = 0; i < el.textTracks.length; i++) {
        const tr = el.textTracks[i];
        tr.mode =
          nativeVideoFullscreen && activeSubLang !== "off" && tr.language === activeSubLang
            ? "showing"
            : "disabled";
      }
    };
    disableNativeTracks();
    el.textTracks.addEventListener?.("addtrack", disableNativeTracks);
    document.addEventListener("fullscreenchange", disableNativeTracks);
    return () => {
      el.textTracks.removeEventListener?.("addtrack", disableNativeTracks);
      document.removeEventListener("fullscreenchange", disableNativeTracks);
    };
  }, [activeSubLang, allSubtitles.length]);

  useEffect(() => {
    const el = mediaType === "audio" ? audioRef.current : videoRef.current;
    if (!el) return;

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    setLevels([]);
    setSelectedLevel(-1);
    setActiveLevel(-1);
    setPlaybackError("");

    if (abrUrl && mediaType !== "audio") {
      if (Hls.isSupported()) {
        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
          startLevel: -1,
          abrEwmaDefaultEstimate: 2_500_000,
          capLevelToPlayerSize: false,
          renderTextTracksNatively: false,
        });
        hls.subtitleDisplay = false;
        hls.subtitleTrack = -1;
        hlsRef.current = hls;
        hls.loadSource(abrUrl);
        hls.attachMedia(el);

        hls.on(Hls.Events.MANIFEST_PARSED, (_e, data) => {
          setPlaybackError("");
          hls.subtitleDisplay = false;
          hls.subtitleTrack = -1;
          const parsedLevels: HlsLevelInfo[] = data.levels
            .map((lvl, idx) => ({
              index: idx,
              height: lvl.height || 0,
              bitrate: lvl.bitrate || 0,
              label: lvl.height ? `${lvl.height}p` : `L${idx}`,
            }))
            .sort((a, b) => b.height - a.height || b.bitrate - a.bitrate);
          setLevels(parsedLevels);
        });

        hls.on(Hls.Events.LEVEL_SWITCHED, (_e, data) => {
          setActiveLevel(data.level);
          const lvl = hls.levels[data.level];
          if (lvl) {
            setStats((prev) => ({
              ...prev,
              currentBitrateKbps: Math.round((lvl.bitrate || 0) / 1000),
              resolution:
                lvl.width && lvl.height ? `${lvl.width}×${lvl.height}` : prev.resolution,
              codec: lvl.codecs || prev.codec,
            }));
          }
        });

        hls.on(Hls.Events.ERROR, (_e, data) => {
          if (!data.fatal) return;
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            hls.recoverMediaError();
            return;
          }
          if (
            data.type === Hls.ErrorTypes.NETWORK_ERROR &&
            data.response?.code !== 401 &&
            data.response?.code !== 404
          ) {
            hls.startLoad();
            return;
          }
          hls.destroy();
          hlsRef.current = null;
          if (streamUrl && streamUrl !== abrUrl) {
            el.src = streamUrl;
          } else {
            setPlaybackError(`Playback failed (${data.details || "HLS error"})`);
          }
        });

        return () => {
          hls.destroy();
          hlsRef.current = null;
        };
      } else if (el.canPlayType("application/vnd.apple.mpegurl")) {
        el.src = abrUrl;
      } else {
        el.src = streamUrl;
      }
    } else {
      el.src = streamUrl;
    }
  }, [abrUrl, streamUrl, mediaType]);

  // Periodic ABR telemetry for Stats for Nerds
  useEffect(() => {
    const id = window.setInterval(() => {
      const el = mediaType === "audio" ? audioRef.current : videoRef.current;
      const hls = hlsRef.current;
      if (!el) return;
      let bufSec = 0;
      for (let i = 0; i < el.buffered.length; i++) {
        if (el.buffered.start(i) <= el.currentTime && el.currentTime <= el.buffered.end(i)) {
          bufSec = el.buffered.end(i) - el.currentTime;
          break;
        }
      }
      const bwEst = hls ? hls.bandwidthEstimate : 0;
      const curLvl = hls && hls.currentLevel >= 0 ? hls.levels[hls.currentLevel] : null;
      setStats((prev) => ({
        bandwidthMbps: bwEst ? Number((bwEst / 1_000_000).toFixed(2)) : prev.bandwidthMbps,
        bufferSec: Number(bufSec.toFixed(1)),
        currentBitrateKbps: curLvl
          ? Math.round((curLvl.bitrate || 0) / 1000)
          : prev.currentBitrateKbps,
        resolution:
          curLvl && curLvl.width
            ? `${curLvl.width}×${curLvl.height}`
            : el instanceof HTMLVideoElement && el.videoWidth
            ? `${el.videoWidth}×${el.videoHeight}`
            : prev.resolution,
        codec: curLvl?.codecs || prev.codec,
      }));
    }, 800);
    return () => window.clearInterval(id);
  }, [mediaType]);

  // Android lock-screen / notification MediaSession controls
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title,
      artist: artist || "ytdlhost",
      artwork: posterUrl ? [{ src: posterUrl, sizes: "512x512", type: "image/webp" }] : [],
    });
    const el = () => (mediaType === "audio" ? audioRef.current : videoRef.current);
    navigator.mediaSession.setActionHandler("play", () => el()?.play());
    navigator.mediaSession.setActionHandler("pause", () => el()?.pause());
    navigator.mediaSession.setActionHandler("seekbackward", () => {
      const m = el();
      if (m) m.currentTime = Math.max(0, m.currentTime - 10);
    });
    navigator.mediaSession.setActionHandler("seekforward", () => {
      const m = el();
      if (m) m.currentTime = Math.min(m.duration || 0, m.currentTime + 10);
    });
  }, [title, artist, posterUrl, mediaType]);

  const handleSubtitleSelect = (lang: string) => {
    setActiveSubLang(lang);
    if (lang !== "off") {
      setLastActiveSubLang(lang);
    }
    try {
      const track = allSubtitles.find((s) => s.lang === lang);
      if (lang === "off") {
        localStorage.setItem(SUB_PREF_LANG_KEY, "off");
      } else if (track && !track.isLocal) {
        localStorage.setItem(SUB_PREF_LANG_KEY, lang);
      }
    } catch {
      // ignore
    }
  };

  // Keyboard shortcut 'C' to toggle subtitles quickly
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "c" || e.key === "C") {
        if (allSubtitles.length === 0) return;
        e.preventDefault();
        if (activeSubLang !== "off") {
          handleSubtitleSelect("off");
        } else {
          const fallback =
            allSubtitles.find((s) => s.lang === lastActiveSubLang)?.lang ||
            allSubtitles[0].lang;
          handleSubtitleSelect(fallback);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSubLang, allSubtitles, lastActiveSubLang]);

  const handleLoadLocalSubtitleFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const text = await file.text();
    const parsed = parseSubtitles(text);
    const id = `local-${file.name.replace(/[^a-zA-Z0-9._-]+/g, "_")}`;
    const blobUrl = URL.createObjectURL(new Blob([text], { type: "text/vtt" }));
    const newTrack: SubtitleTrack = {
      lang: id,
      label: file.name.replace(/\.(vtt|srt)$/i, ""),
      url: blobUrl,
      isLocal: true,
    };
    setLocalCueMap((prev) => ({ ...prev, [id]: parsed }));
    setLocalSubs((prev) => [newTrack, ...prev.filter((x) => x.lang !== id)]);
    setActiveSubLang(id);
    setLastActiveSubLang(id);
  };

  const activeEl = () => (mediaType === "audio" ? audioRef.current : videoRef.current);

  const togglePlay = () => {
    const el = activeEl();
    if (!el) return;
    if (el.paused) el.play().catch(() => {});
    else el.pause();
  };

  const handleQualitySelect = (levelIndex: number) => {
    setSelectedLevel(levelIndex);
    const hls = hlsRef.current;
    if (hls) {
      hls.currentLevel = levelIndex; // -1 returns to Auto ABR
      if (levelIndex === -1 && bwProfile === "auto") {
        hls.autoLevelCapping = -1;
      }
    }
    setShowControlsMenu(false);
  };

  const handleBwProfileSelect = (profileId: string) => {
    setBwProfile(profileId);
    const hls = hlsRef.current;
    if (!hls) return;
    const prof = BANDWIDTH_PROFILES.find((p) => p.id === profileId);
    if (!prof || prof.capBps === 0) {
      hls.autoLevelCapping = -1;
      hls.currentLevel = -1;
      setSelectedLevel(-1);
      return;
    }
    let maxIdx = -1;
    for (let i = 0; i < hls.levels.length; i++) {
      if ((hls.levels[i].bitrate || 0) <= prof.capBps) {
        maxIdx = i;
      }
    }
    if (maxIdx === -1 && hls.levels.length > 0) {
      let minVal = Infinity;
      hls.levels.forEach((l, i) => {
        if ((l.bitrate || 0) < minVal) {
          minVal = l.bitrate || 0;
          maxIdx = i;
        }
      });
    }
    hls.autoLevelCapping = maxIdx;
    hls.currentLevel = -1;
    setSelectedLevel(-1);
  };

  const handleSpeedChange = (rate: number) => {
    setPlaybackRate(rate);
    const el = activeEl();
    if (el) el.playbackRate = rate;
  };

  const togglePiP = async () => {
    const el = videoRef.current;
    if (!el || !document.pictureInPictureEnabled) return;
    if (document.pictureInPictureElement) {
      await document.exitPictureInPicture();
    } else {
      await el.requestPictureInPicture();
    }
  };

  const toggleFullscreen = () => {
    const target = containerRef.current || videoRef.current;
    if (!target) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      target.requestFullscreen?.().catch(() => {});
    }
  };

  const activeLevelObj = levels.find((l) => l.index === activeLevel);
  const selectedLevelObj = levels.find((l) => l.index === selectedLevel);
  const qualityBadgeLabel =
    selectedLevel === -1
      ? `Auto${activeLevelObj ? ` · ${activeLevelObj.label}` : ""}`
      : selectedLevelObj?.label || "Manual";

  const activeSubTrack = allSubtitles.find((s) => s.lang === activeSubLang) || null;
  const activeCueLines = useMemo(
    () =>
      activeSubLang !== "off"
        ? findActiveCueLines(cues, currentTime - subOffsetSec)
        : [],
    [activeSubLang, cues, currentTime, subOffsetSec]
  );

  const subShortCode = activeSubTrack
    ? activeSubTrack.isLocal
      ? "FILE"
      : activeSubTrack.lang.split(/[-_]/)[0].slice(0, 4).toUpperCase()
    : "";

  return (
    <div className="space-y-3">
      <div
        ref={containerRef}
        className="flex flex-col overflow-hidden rounded-xl border border-zinc-200 bg-zinc-950 dark:border-zinc-800"
      >
        {mediaType === "audio" ? (
          <div className="relative flex flex-col items-center justify-center gap-4 px-6 py-10 text-zinc-100">
            {posterUrl ? (
              <img
                src={posterUrl}
                alt={title}
                className="h-36 w-36 rounded-xl border border-zinc-800 object-cover shadow-lg"
              />
            ) : (
              <div className="flex h-28 w-28 items-center justify-center rounded-2xl border border-zinc-800 bg-zinc-900">
                <Music className="h-10 w-10 text-zinc-400" />
              </div>
            )}
            <div className="text-center">
              <div className="text-sm font-semibold">{title}</div>
              {artist && <div className="text-xs text-zinc-400">{artist}</div>}
            </div>
            {activeCueLines.length > 0 && (
              <div className="mt-1 max-w-xl rounded-lg bg-zinc-900/90 px-3 py-1.5 text-center text-xs text-zinc-100">
                {activeCueLines.map((ln, idx) => (
                  <div key={idx}>{ln}</div>
                ))}
              </div>
            )}
            <audio
              ref={audioRef}
              preload="metadata"
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onError={() => setPlaybackError("Audio stream failed to load")}
              onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
              onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
              className="hidden"
            />
          </div>
        ) : (
          <div className="relative aspect-video w-full flex-1 bg-black">
            <video
              ref={videoRef}
              poster={posterUrl || undefined}
              playsInline
              preload="metadata"
              onClick={() => {
                setShowSubsMenu(false);
                setShowControlsMenu(false);
                togglePlay();
              }}
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onError={() => setPlaybackError("Video stream failed to load")}
              onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
              onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
              className="h-full w-full cursor-pointer object-contain"
            >
              {allSubtitles
                .filter((s) => !s.isLocal)
                .map((s) => (
                  <track
                    key={s.lang}
                    kind="subtitles"
                    src={s.url}
                    srcLang={s.lang}
                    label={s.label}
                  />
                ))}
            </video>

            {/* Custom Subtitle Cue Overlay (Fullscreen-compatible & styled) */}
            {activeCueLines.length > 0 && (
              <div
                className={`pointer-events-none absolute inset-x-4 z-20 flex flex-col items-center text-center transition-all ${
                  SUB_POS_CLASSES[subStyle.pos]
                }`}
              >
                <div
                  className={`max-w-[92%] rounded-lg px-3 py-1.5 font-medium leading-snug text-white sm:max-w-[80%] ${
                    SUB_SIZE_CLASSES[subStyle.size]
                  } ${
                    subStyle.bg === "box"
                      ? "bg-black/80 shadow-lg backdrop-blur-[2px]"
                      : subStyle.bg === "dim"
                      ? "bg-black/45"
                      : "bg-transparent [text-shadow:0_1px_3px_rgba(0,0,0,0.98),0_0_8px_rgba(0,0,0,0.95)]"
                  }`}
                >
                  {activeCueLines.map((line, idx) => (
                    <div key={idx}>{line}</div>
                  ))}
                </div>
              </div>
            )}

            {/* Stats for Nerds HUD */}
            {showStats && (
              <div className="pointer-events-none absolute left-3 top-3 z-20 rounded-lg border border-zinc-700/80 bg-zinc-950/85 px-3 py-2 font-mono text-[11px] text-zinc-200 backdrop-blur">
                <div className="mb-1 flex items-center gap-1.5 text-emerald-400">
                  <Activity className="h-3 w-3" />
                  <span>ABR TELEMETRY</span>
                </div>
                <div>Res: {stats.resolution || "—"}</div>
                <div>Rate: {formatBitrate(stats.currentBitrateKbps)}</div>
                <div>Est BW: {stats.bandwidthMbps ? `${stats.bandwidthMbps} Mbps` : "—"}</div>
                <div>Buffer: {stats.bufferSec}s</div>
                {activeSubTrack && (
                  <div>
                    Subs: {activeSubTrack.label} ({cues.length} cues)
                  </div>
                )}
                {stats.codec && <div className="max-w-52 truncate">Codec: {stats.codec}</div>}
              </div>
            )}

            {playbackError && (
              <div className="absolute inset-x-4 bottom-4 z-20 rounded-lg border border-red-500/40 bg-zinc-950/90 px-3 py-2 text-center font-mono text-xs text-red-400">
                {playbackError}
              </div>
            )}
          </div>
        )}

        {/* Custom Crisp Control Bar */}
        <div className="border-t border-zinc-800 bg-zinc-950/95 px-3 py-2.5 text-zinc-100">
          {/* Seek Bar */}
          <input
            type="range"
            min={0}
            max={duration || 100}
            step={0.1}
            value={Math.min(currentTime, duration || 100)}
            onChange={(e) => {
              const t = Number(e.target.value);
              const el = activeEl();
              if (el) el.currentTime = t;
              setCurrentTime(t);
            }}
            className="mb-2 h-1.5 w-full cursor-pointer accent-emerald-500"
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={togglePlay}
                className="flex h-8 w-8 items-center justify-center rounded-lg bg-zinc-100 text-zinc-950 transition hover:bg-white"
                title={playing ? "Pause" : "Play"}
              >
                {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
              </button>

              <button
                type="button"
                onClick={() => {
                  const el = activeEl();
                  if (el) {
                    el.muted = !muted;
                    setMuted(!muted);
                  }
                }}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-800 text-zinc-300 hover:border-zinc-600 hover:text-white"
                title={muted ? "Unmute" : "Mute"}
              >
                {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              </button>

              <span className="font-mono text-xs text-zinc-400">
                {formatDuration(currentTime)} / {formatDuration(duration)}
              </span>
            </div>

            <div className="relative flex items-center gap-1.5">
              {/* Hidden file input for custom local .vtt/.srt */}
              <input
                ref={localSubInputRef}
                type="file"
                accept=".vtt,.srt"
                onChange={handleLoadLocalSubtitleFile}
                className="hidden"
              />

              {/* Quality / ABR Pill */}
              {levels.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setShowSubsMenu(false);
                    setShowControlsMenu((s) => !s);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 font-mono text-[11px] font-medium text-emerald-400 transition hover:bg-emerald-500/20"
                  title="Adaptive Bitrate & Quality Controls"
                >
                  <SlidersHorizontal className="h-3 w-3" />
                  {qualityBadgeLabel}
                </button>
              )}

              {/* Playback Speed */}
              <button
                type="button"
                onClick={() => {
                  const rates = [1, 1.25, 1.5, 2, 0.75];
                  const next = rates[(rates.indexOf(playbackRate) + 1) % rates.length];
                  handleSpeedChange(next);
                }}
                className="rounded-lg border border-zinc-800 px-2 py-1 font-mono text-[11px] text-zinc-300 hover:border-zinc-600"
                title="Playback Speed"
              >
                {playbackRate}x
              </button>

              {/* Multi-language Subtitles Control Button */}
              {(mediaType !== "audio" || allSubtitles.length > 0) && (
                <button
                  type="button"
                  onClick={() => {
                    setShowControlsMenu(false);
                    setShowSubsMenu((s) => !s);
                  }}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2 font-mono text-[11px] transition ${
                    activeSubLang !== "off"
                      ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-400"
                      : showSubsMenu
                      ? "border-zinc-600 bg-zinc-900 text-white"
                      : "border-zinc-800 text-zinc-400 hover:border-zinc-600 hover:text-zinc-200"
                  }`}
                  title="Subtitles & Closed Captions (Press C to toggle)"
                >
                  {loadingSubCues ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Subtitles className="h-4 w-4" />
                  )}
                  {activeSubLang !== "off" ? (
                    <span>{subShortCode}</span>
                  ) : allSubtitles.length > 0 ? (
                    <span className="text-[10px] text-zinc-500">{allSubtitles.length}</span>
                  ) : null}
                </button>
              )}

              {mediaType !== "audio" && (
                <>
                  <button
                    type="button"
                    onClick={() => setShowStats((s) => !s)}
                    className={`flex h-8 w-8 items-center justify-center rounded-lg border ${
                      showStats
                        ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-400"
                        : "border-zinc-800 text-zinc-400 hover:border-zinc-600"
                    }`}
                    title="Stats for Nerds (ABR Telemetry)"
                  >
                    <Gauge className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={togglePiP}
                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-800 text-zinc-400 hover:border-zinc-600 hover:text-white"
                    title="Picture in Picture"
                  >
                    <PictureInPicture2 className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={toggleFullscreen}
                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-800 text-zinc-400 hover:border-zinc-600 hover:text-white"
                    title="Fullscreen"
                  >
                    <Maximize2 className="h-4 w-4" />
                  </button>
                </>
              )}

              {/* Subtitles Multi-Language + Appearance + Timing Popover */}
              {showSubsMenu && (
                <div className="absolute bottom-11 right-0 z-30 w-72 rounded-xl border border-zinc-800 bg-zinc-950 p-3 shadow-2xl sm:w-80">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="font-mono text-[10px] uppercase tracking-wider text-zinc-400">
                      Subtitles ({allSubtitles.length})
                    </span>
                    <div className="flex items-center gap-1">
                      {mediaId && mediaType !== "audio" && (
                        <button
                          type="button"
                          onClick={() => void handleSyncEmbeddedSubtitles(false)}
                          disabled={syncingEmbedded}
                          className="inline-flex items-center gap-1 rounded-md border border-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400 hover:border-zinc-600 hover:text-zinc-200 disabled:opacity-50"
                          title="Extract embedded subtitle tracks from video container metadata"
                        >
                          <RefreshCw
                            className={`h-2.5 w-2.5 ${syncingEmbedded ? "animate-spin" : ""}`}
                          />
                          <span>Meta</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => localSubInputRef.current?.click()}
                        className="inline-flex items-center gap-1 rounded-md border border-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300 hover:border-zinc-600 hover:text-white"
                        title="Load local .vtt or .srt subtitle file"
                      >
                        <FileUp className="h-2.5 w-2.5" />
                        <span>.VTT/.SRT</span>
                      </button>
                      {activeSubTrack && (
                        <a
                          href={activeSubTrack.url}
                          download={`${title.slice(0, 40)}.${activeSubTrack.lang}.vtt`}
                          className="inline-flex items-center rounded-md border border-zinc-800 p-1 text-zinc-400 hover:border-zinc-600 hover:text-white"
                          title="Download active WebVTT track"
                        >
                          <Download className="h-2.5 w-2.5" />
                        </a>
                      )}
                    </div>
                  </div>

                  {allSubtitles.length > 6 && (
                    <div className="relative mb-2">
                      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-zinc-500" />
                      <input
                        type="text"
                        value={subSearch}
                        onChange={(e) => setSubSearch(e.target.value)}
                        placeholder="Filter language (e.g. English, sk, ja)..."
                        className="w-full rounded-lg border border-zinc-800 bg-zinc-900 py-1.5 pl-7 pr-2.5 text-xs text-zinc-100 outline-none focus:border-emerald-500"
                      />
                    </div>
                  )}

                  <div className="max-h-44 space-y-1 overflow-y-auto pr-0.5">
                    <button
                      type="button"
                      onClick={() => handleSubtitleSelect("off")}
                      className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs ${
                        activeSubLang === "off"
                          ? "bg-emerald-500/15 font-medium text-emerald-400"
                          : "text-zinc-300 hover:bg-zinc-900"
                      }`}
                    >
                      <span>Off</span>
                      {activeSubLang === "off" && <Check className="h-3.5 w-3.5" />}
                    </button>

                    {filteredSubtitles.map((s) => {
                      const active = activeSubLang === s.lang;
                      return (
                        <button
                          key={s.lang}
                          type="button"
                          onClick={() => handleSubtitleSelect(s.lang)}
                          className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs ${
                            active
                              ? "bg-emerald-500/15 font-medium text-emerald-400"
                              : "text-zinc-300 hover:bg-zinc-900"
                          }`}
                        >
                          <span className="truncate">{s.label}</span>
                          <span className="flex shrink-0 items-center gap-1 font-mono text-[10px]">
                            {s.isLocal && (
                              <span className="rounded border border-emerald-500/40 px-1 text-[9px] text-emerald-400">
                                LOCAL
                              </span>
                            )}
                            {s.auto && (
                              <span className="rounded border border-zinc-700 px-1 text-[9px] text-zinc-400">
                                AUTO
                              </span>
                            )}
                            <span className="text-zinc-500">
                              {s.isLocal ? "" : s.lang.toUpperCase()}
                            </span>
                            {active && <Check className="h-3.5 w-3.5 text-emerald-400" />}
                          </span>
                        </button>
                      );
                    })}

                    {allSubtitles.length === 0 && (
                      <div className="rounded-lg border border-dashed border-zinc-800 px-2.5 py-3 text-center text-[11px] text-zinc-500">
                        No embedded subtitles found. Load a local .VTT/.SRT file above.
                      </div>
                    )}
                  </div>

                  {/* Style & Timing Controls */}
                  <div className="mt-2.5 space-y-2 border-t border-zinc-800 pt-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[10px] uppercase text-zinc-500">Size</span>
                      <div className="flex gap-1">
                        {(
                          [
                            ["sm", "S"],
                            ["md", "M"],
                            ["lg", "L"],
                            ["xl", "XL"],
                          ] as const
                        ).map(([id, lbl]) => (
                          <button
                            key={id}
                            type="button"
                            onClick={() => setSubStyle((p) => ({ ...p, size: id }))}
                            className={`rounded border px-2 py-0.5 font-mono text-[10px] ${
                              subStyle.size === id
                                ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-400"
                                : "border-zinc-800 text-zinc-400 hover:border-zinc-700"
                            }`}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[10px] uppercase text-zinc-500">Style</span>
                      <div className="flex gap-1">
                        {(
                          [
                            ["box", "Box"],
                            ["dim", "Dim"],
                            ["outline", "Clean"],
                          ] as const
                        ).map(([id, lbl]) => (
                          <button
                            key={id}
                            type="button"
                            onClick={() => setSubStyle((p) => ({ ...p, bg: id }))}
                            className={`rounded border px-2 py-0.5 font-mono text-[10px] ${
                              subStyle.bg === id
                                ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-400"
                                : "border-zinc-800 text-zinc-400 hover:border-zinc-700"
                            }`}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[10px] uppercase text-zinc-500">Pos</span>
                      <div className="flex gap-1">
                        {(
                          [
                            ["low", "Low"],
                            ["mid", "Mid"],
                            ["top", "Top"],
                          ] as const
                        ).map(([id, lbl]) => (
                          <button
                            key={id}
                            type="button"
                            onClick={() => setSubStyle((p) => ({ ...p, pos: id }))}
                            className={`rounded border px-2 py-0.5 font-mono text-[10px] ${
                              subStyle.pos === id
                                ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-400"
                                : "border-zinc-800 text-zinc-400 hover:border-zinc-700"
                            }`}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[10px] uppercase text-zinc-500">Sync</span>
                      <div className="flex items-center gap-1 font-mono text-[10px]">
                        <button
                          type="button"
                          onClick={() => setSubOffsetSec((v) => Number((v - 0.5).toFixed(2)))}
                          className="rounded border border-zinc-800 px-1.5 py-0.5 text-zinc-300 hover:border-zinc-600"
                        >
                          -0.5s
                        </button>
                        <button
                          type="button"
                          onClick={() => setSubOffsetSec(0)}
                          className="min-w-12 rounded border border-zinc-800 px-1.5 py-0.5 text-center text-zinc-400 hover:border-zinc-600"
                          title="Reset timing offset"
                        >
                          {subOffsetSec > 0 ? `+${subOffsetSec}s` : `${subOffsetSec}s`}
                        </button>
                        <button
                          type="button"
                          onClick={() => setSubOffsetSec((v) => Number((v + 0.5).toFixed(2)))}
                          className="rounded border border-zinc-800 px-1.5 py-0.5 text-zinc-300 hover:border-zinc-600"
                        >
                          +0.5s
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* ABR Quality + Bandwidth Throttle Popover */}
              {showControlsMenu && levels.length > 0 && (
                <div className="absolute bottom-11 right-0 z-30 w-64 rounded-xl border border-zinc-800 bg-zinc-950 p-3 shadow-2xl">
                  <div className="mb-1.5 font-mono text-[10px] uppercase tracking-wider text-zinc-400">
                    Quality Rung
                  </div>
                  <div className="mb-3 space-y-1">
                    <button
                      type="button"
                      onClick={() => handleQualitySelect(-1)}
                      className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs ${
                        selectedLevel === -1
                          ? "bg-emerald-500/15 font-medium text-emerald-400"
                          : "text-zinc-300 hover:bg-zinc-900"
                      }`}
                    >
                      <span>Auto (YouTube ABR)</span>
                      {activeLevelObj && (
                        <span className="font-mono text-[10px] text-zinc-400">
                          {activeLevelObj.label}
                        </span>
                      )}
                    </button>
                    {levels.map((lvl) => (
                      <button
                        key={lvl.index}
                        type="button"
                        onClick={() => handleQualitySelect(lvl.index)}
                        className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs ${
                          selectedLevel === lvl.index
                            ? "bg-emerald-500/15 font-medium text-emerald-400"
                            : "text-zinc-300 hover:bg-zinc-900"
                        }`}
                      >
                        <span>{lvl.label}</span>
                        <span className="font-mono text-[10px] text-zinc-400">
                          {formatBitrate(Math.round(lvl.bitrate / 1000))}
                        </span>
                      </button>
                    ))}
                  </div>

                  <div className="mb-1.5 border-t border-zinc-800 pt-2 font-mono text-[10px] uppercase tracking-wider text-zinc-400">
                    Bandwidth Control
                  </div>
                  <div className="space-y-1">
                    {BANDWIDTH_PROFILES.map((bp) => (
                      <button
                        key={bp.id}
                        type="button"
                        onClick={() => {
                          handleBwProfileSelect(bp.id);
                          setShowControlsMenu(false);
                        }}
                        className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs ${
                          bwProfile === bp.id
                            ? "bg-zinc-800 font-medium text-white"
                            : "text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200"
                        }`}
                      >
                        <span>{bp.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Stored ABR Bitrate Ladder Strip */}
      {tracks.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-mono text-[10px] uppercase tracking-wider text-zinc-500">
            Stored Streams:
          </span>
          {tracks.map((tr, i) => (
            <span
              key={i}
              className="rounded border border-zinc-200 bg-zinc-100 px-2 py-0.5 font-mono text-[11px] text-zinc-700 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300"
            >
              {tr.label} · {formatBitrate(tr.bitrate_kbps)}
            </span>
          ))}
        </div>
      )}

      {/* Chapters Strip */}
      {chapters.length > 0 && (
        <div className="rounded-xl border border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900/60">
          <div className="mb-2 font-mono text-[10px] uppercase tracking-wider text-zinc-500">
            Chapters ({chapters.length})
          </div>
          <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
            {chapters.map((ch, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => {
                  const el = activeEl();
                  if (el) {
                    el.currentTime = ch.start_time;
                    el.play().catch(() => {});
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-1 text-left text-xs text-zinc-700 transition hover:border-emerald-500/50 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300"
              >
                <span className="font-mono text-[10px] text-emerald-600 dark:text-emerald-400">
                  {formatDuration(ch.start_time)}
                </span>
                <span className="max-w-48 truncate">{ch.title}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
