import Hls from "hls.js";
import {
  Activity,
  Gauge,
  Maximize2,
  Music,
  Pause,
  PictureInPicture2,
  Play,
  SlidersHorizontal,
  Subtitles,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { formatBitrate, formatDuration } from "../lib/formatters";

interface AbrTrackHint {
  label: string;
  height: number | null;
  bitrate_kbps: number;
  track_type?: string;
}

interface SubtitleTrack {
  lang: string;
  label: string;
  url: string;
}

interface ChapterItem {
  title: string;
  start_time: number;
  end_time: number;
}

interface AbrPlayerProps {
  title: string;
  artist?: string;
  mediaType: "video" | "audio" | "abr";
  streamUrl: string;
  abrUrl?: string | null;
  posterUrl?: string | null;
  subtitles?: SubtitleTrack[];
  chapters?: ChapterItem[];
  tracks?: AbrTrackHint[];
}

interface HlsLevelInfo {
  index: number;
  height: number;
  bitrate: number;
  label: string;
}

const BANDWIDTH_PROFILES = [
  { id: "auto", label: "Auto (Measured)", capBps: 0 },
  { id: "4g", label: "4G Sim · 3 Mbps", capBps: 3_000_000 },
  { id: "3g", label: "3G Sim · 1.2 Mbps", capBps: 1_200_000 },
  { id: "saver", label: "Save Data · 650 Kbps", capBps: 650_000 },
];

export function AbrPlayer({
  title,
  artist,
  mediaType,
  streamUrl,
  abrUrl,
  posterUrl,
  subtitles = [],
  chapters = [],
  tracks = [],
}: AbrPlayerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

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
  const [showStats, setShowStats] = useState(false);
  const [activeSubLang, setActiveSubLang] = useState<string>("off");
  const [playbackError, setPlaybackError] = useState<string>("");

  const [stats, setStats] = useState({
    bandwidthMbps: 0,
    bufferSec: 0,
    currentBitrateKbps: 0,
    resolution: "",
    codec: "",
  });

  useEffect(() => {
    const el = mediaType === "audio" ? audioRef.current : videoRef.current;
    if (!el) return;

    // Clean previous HLS instance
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
        });
        hlsRef.current = hls;
        hls.loadSource(abrUrl);
        hls.attachMedia(el);

        hls.on(Hls.Events.MANIFEST_PARSED, (_e, data) => {
          setPlaybackError("");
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
              resolution: lvl.width && lvl.height ? `${lvl.width}×${lvl.height}` : prev.resolution,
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
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR && data.response?.code !== 401 && data.response?.code !== 404) {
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
        currentBitrateKbps: curLvl ? Math.round((curLvl.bitrate || 0) / 1000) : prev.currentBitrateKbps,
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
    // Cap HLS auto ABR to the highest level fitting within simulated bandwidth cap
    let maxIdx = -1;
    for (let i = 0; i < hls.levels.length; i++) {
      if ((hls.levels[i].bitrate || 0) <= prof.capBps) {
        maxIdx = i;
      }
    }
    if (maxIdx === -1 && hls.levels.length > 0) {
      // Pick lowest bitrate level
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

  const handleSubtitleChange = (lang: string) => {
    setActiveSubLang(lang);
    const el = videoRef.current;
    if (!el) return;
    for (let i = 0; i < el.textTracks.length; i++) {
      const tr = el.textTracks[i];
      tr.mode = tr.language === lang ? "showing" : "disabled";
    }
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

  return (
    <div className="space-y-3">
      <div
        ref={containerRef}
        className="relative overflow-hidden rounded-xl border border-zinc-200 bg-zinc-950 dark:border-zinc-800"
      >
        {mediaType === "audio" ? (
          <div className="flex flex-col items-center justify-center gap-4 px-6 py-10 text-zinc-100">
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
          <div className="relative aspect-video w-full bg-black">
            <video
              ref={videoRef}
              poster={posterUrl || undefined}
              playsInline
              preload="metadata"
              onClick={togglePlay}
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onError={() => setPlaybackError("Video stream failed to load")}
              onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
              onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
              className="h-full w-full cursor-pointer object-contain"
            >
              {subtitles.map((s) => (
                <track
                  key={s.lang}
                  kind="subtitles"
                  src={s.url}
                  srcLang={s.lang}
                  label={s.label}
                />
              ))}
            </video>

            {/* Stats for Nerds HUD */}
            {showStats && (
              <div className="pointer-events-none absolute left-3 top-3 rounded-lg border border-zinc-700/80 bg-zinc-950/85 px-3 py-2 font-mono text-[11px] text-zinc-200 backdrop-blur">
                <div className="mb-1 flex items-center gap-1.5 text-emerald-400">
                  <Activity className="h-3 w-3" />
                  <span>ABR TELEMETRY</span>
                </div>
                <div>Res: {stats.resolution || "—"}</div>
                <div>Rate: {formatBitrate(stats.currentBitrateKbps)}</div>
                <div>Est BW: {stats.bandwidthMbps ? `${stats.bandwidthMbps} Mbps` : "—"}</div>
                <div>Buffer: {stats.bufferSec}s</div>
                {stats.codec && <div className="max-w-52 truncate">Codec: {stats.codec}</div>}
              </div>
            )}

            {playbackError && (
              <div className="absolute inset-x-4 bottom-4 rounded-lg border border-red-500/40 bg-zinc-950/90 px-3 py-2 text-center font-mono text-xs text-red-400">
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
              {/* Quality / ABR Pill */}
              {levels.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowControlsMenu((s) => !s)}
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

              {/* Subtitles toggle */}
              {subtitles.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    handleSubtitleChange(activeSubLang === "off" ? subtitles[0].lang : "off")
                  }
                  className={`flex h-8 w-8 items-center justify-center rounded-lg border ${
                    activeSubLang !== "off"
                      ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-400"
                      : "border-zinc-800 text-zinc-400 hover:border-zinc-600"
                  }`}
                  title="Toggle Subtitles"
                >
                  <Subtitles className="h-4 w-4" />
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
