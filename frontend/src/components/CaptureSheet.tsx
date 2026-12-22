import {
  Check,
  Cookie,
  Download,
  Film,
  Layers,
  Loader2,
  Music,
  Scissors,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { apiFetch } from "../lib/api";
import { formatBitrate, formatBytes, formatDuration } from "../lib/formatters";
import type { CookieProfileItem, ProbeResult } from "../types/api";
import { ProviderGlyph } from "./Icons";

interface CaptureSheetProps {
  open: boolean;
  initialUrl?: string;
  initialTitle?: string;
  cookieProfiles: CookieProfileItem[];
  onClose: () => void;
  onQueued: () => void;
  onOpenCookieImport: () => void;
}

const LADDER_OPTIONS = [2160, 1440, 1080, 720, 480, 360];

export function CaptureSheet({
  open,
  initialUrl = "",
  initialTitle = "",
  cookieProfiles,
  onClose,
  onQueued,
  onOpenCookieImport,
}: CaptureSheetProps) {
  const [url, setUrl] = useState(initialUrl);
  const [mode, setMode] = useState<"abr" | "single" | "audio">("abr");
  const [ladder, setLadder] = useState<number[]>([1080, 720, 480, 360]);
  const [container, setContainer] = useState<"mp4" | "mkv" | "webm">("mp4");
  const [audioFormat, setAudioFormat] = useState<"m4a" | "mp3" | "opus">("m4a");
  const [selectedVideoFmt, setSelectedVideoFmt] = useState<string>("");
  const [selectedAudioFmt, setSelectedAudioFmt] = useState<string>("");
  const [cookieProfileId, setCookieProfileId] = useState<string>("");
  const [embedSubtitles, setEmbedSubtitles] = useState(true);
  const [autoSubtitles, setAutoSubtitles] = useState(true);
  const [embedChapters, setEmbedChapters] = useState(true);
  const [sponsorblock, setSponsorblock] = useState(false);
  const [keepFlatMp4, setKeepFlatMp4] = useState(true);
  const [showTrim, setShowTrim] = useState(false);
  const [trimStart, setTrimStart] = useState("");
  const [trimEnd, setTrimEnd] = useState("");

  const [probing, setProbing] = useState(false);
  const [probe, setProbe] = useState<ProbeResult | null>(null);
  const [selectedPlaylistUrls, setSelectedPlaylistUrls] = useState<Set<string>>(new Set());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (open) {
      if (initialUrl) {
        setUrl(initialUrl);
        setProbe(null);
        setError("");
      }
    }
  }, [open, initialUrl]);

  // Auto-probe when opened directly from an Android Share Target URL!
  useEffect(() => {
    if (open && initialUrl && !probe && !probing) {
      void runProbe(initialUrl);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialUrl]);

  if (!open) return null;

  const runProbe = async (targetUrl?: string) => {
    const clean = (targetUrl ?? url).trim();
    if (!clean) return;
    setProbing(true);
    setError("");
    setProbe(null);
    setSelectedVideoFmt("");
    setSelectedAudioFmt("");

    try {
      const res = await apiFetch<ProbeResult>("/api/probe", {
        method: "POST",
        body: JSON.stringify({
          url: clean,
          cookie_profile_id: cookieProfileId || null,
        }),
      });
      setProbe(res);
      if (res.matched_cookie_profile && !cookieProfileId) {
        setCookieProfileId(res.matched_cookie_profile.id);
      }
      if (res.recommended_abr_ladder && res.recommended_abr_ladder.length > 0) {
        setLadder(res.recommended_abr_ladder);
      }
      if (res.is_playlist && res.entries) {
        setSelectedPlaylistUrls(new Set(res.entries.map((e) => e.url).filter(Boolean)));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to inspect formats");
    } finally {
      setProbing(false);
    }
  };

  const toggleLadderHeight = (h: number) => {
    setLadder((prev) =>
      prev.includes(h) ? (prev.length > 1 ? prev.filter((x) => x !== h) : prev) : [...prev, h].sort((a, b) => b - a)
    );
  };

  const buildFormatId = (): string | null => {
    if (mode === "single") {
      if (selectedVideoFmt && selectedAudioFmt) return `${selectedVideoFmt}+${selectedAudioFmt}`;
      if (selectedVideoFmt) return selectedVideoFmt;
    }
    if (mode === "audio" && selectedAudioFmt) {
      return selectedAudioFmt;
    }
    return null;
  };

  const handleEnqueue = async () => {
    const clean = url.trim();
    if (!clean) {
      setError("Paste a media URL or share a link from Android");
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const isPlaylist = Boolean(probe?.is_playlist && probe.entries?.length);
      const playlistItems =
        isPlaylist && probe?.entries
          ? probe.entries
              .filter((e) => selectedPlaylistUrls.has(e.url))
              .map((e) => ({
                url: e.url,
                title: e.title,
                thumbnail_url: e.thumbnail_url,
              }))
          : [];

      if (isPlaylist && playlistItems.length === 0) {
        setError("Select at least one playlist entry");
        setSubmitting(false);
        return;
      }

      await apiFetch("/api/jobs", {
        method: "POST",
        body: JSON.stringify(
          isPlaylist
            ? {
                items: playlistItems,
                mode,
                abr_ladder: ladder,
                container,
                audio_format: audioFormat,
                embed_subtitles: embedSubtitles,
                auto_subtitles: autoSubtitles,
                embed_chapters: embedChapters,
                sponsorblock,
                keep_flat_mp4: keepFlatMp4,
                cookie_profile_id: cookieProfileId || null,
              }
            : {
                url: clean,
                title: probe?.title || initialTitle || undefined,
                thumbnail_url: probe?.thumbnail_url || undefined,
                mode,
                format_id: buildFormatId(),
                abr_ladder: ladder,
                container,
                audio_format: audioFormat,
                embed_subtitles: embedSubtitles,
                auto_subtitles: autoSubtitles,
                embed_chapters: embedChapters,
                sponsorblock,
                keep_flat_mp4: keepFlatMp4,
                trim_start: trimStart || null,
                trim_end: trimEnd || null,
                cookie_profile_id: cookieProfileId || null,
              }
        ),
      });
      onQueued();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to enqueue download");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-4">
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl border border-zinc-200 bg-white shadow-2xl sm:rounded-2xl dark:border-zinc-800 dark:bg-zinc-950">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-3.5 dark:border-zinc-800">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950">
              <Download className="h-3.5 w-3.5" />
            </div>
            <div>
              <h2 className="text-sm font-semibold">Capture Media</h2>
              <p className="text-[11px] text-zinc-500">
                1,000+ providers · Format picker · Adaptive bitrate ladder
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-zinc-900 dark:hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {/* URL Bar + Inspect Button */}
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="Paste YouTube, TikTok, Instagram, X, Reddit, Vimeo, or any video link..."
              className="flex-1 rounded-xl border border-zinc-300 bg-zinc-50 px-3.5 py-2.5 text-sm outline-none transition focus:border-emerald-500 dark:border-zinc-800 dark:bg-zinc-900"
            />
            <button
              type="button"
              onClick={() => runProbe()}
              disabled={probing || !url.trim()}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-zinc-300 bg-white px-4 py-2.5 text-xs font-semibold text-zinc-900 transition hover:border-zinc-500 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:border-zinc-500"
            >
              {probing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Search className="h-3.5 w-3.5" />
              )}
              <span>Inspect</span>
            </button>
          </div>

          {error && (
            <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-600 dark:text-red-400">
              <div className="font-medium">{error}</div>
              {(error.toLowerCase().includes("sign in") ||
                error.toLowerCase().includes("cookie") ||
                error.toLowerCase().includes("login") ||
                error.toLowerCase().includes("bot")) && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenCookieImport();
                  }}
                  className="mt-1.5 inline-flex items-center gap-1 font-semibold underline"
                >
                  <Cookie className="h-3 w-3" /> Import site cookies from Android
                </button>
              )}
            </div>
          )}

          {/* Probe Result Card */}
          {probe && (
            <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-3.5 dark:border-zinc-800 dark:bg-zinc-900/50">
              <div className="flex gap-3">
                {probe.thumbnail_url && (
                  <img
                    src={probe.thumbnail_url}
                    alt={probe.title}
                    className="h-20 w-32 shrink-0 rounded-lg border border-zinc-200 object-cover dark:border-zinc-800"
                  />
                )}
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-1.5">
                    <ProviderGlyph badge={probe.provider_badge} />
                    {probe.duration_sec ? (
                      <span className="font-mono text-[11px] text-zinc-500">
                        {formatDuration(probe.duration_sec)}
                      </span>
                    ) : null}
                    {probe.is_playlist && (
                      <span className="rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] text-emerald-500">
                        PLAYLIST · {probe.entry_count}
                      </span>
                    )}
                  </div>
                  <div className="line-clamp-2 text-sm font-semibold">{probe.title}</div>
                  {probe.uploader && (
                    <div className="truncate text-xs text-zinc-500">{probe.uploader}</div>
                  )}
                </div>
              </div>

              {/* Playlist selector */}
              {probe.is_playlist && probe.entries && (
                <div className="mt-3 max-h-48 space-y-1 overflow-y-auto border-t border-zinc-200 pt-2.5 dark:border-zinc-800">
                  <div className="mb-1 flex items-center justify-between text-[11px] text-zinc-500">
                    <span>Select items ({selectedPlaylistUrls.size}/{probe.entries.length})</span>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedPlaylistUrls(
                          selectedPlaylistUrls.size === probe.entries!.length
                            ? new Set()
                            : new Set(probe.entries!.map((e) => e.url))
                        )
                      }
                      className="font-medium text-emerald-600 dark:text-emerald-400"
                    >
                      Toggle All
                    </button>
                  </div>
                  {probe.entries.map((entry) => {
                    const checked = selectedPlaylistUrls.has(entry.url);
                    return (
                      <label
                        key={entry.id + entry.index}
                        className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-xs hover:bg-zinc-200/50 dark:hover:bg-zinc-800/70"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            setSelectedPlaylistUrls((prev) => {
                              const next = new Set(prev);
                              if (next.has(entry.url)) next.delete(entry.url);
                              else next.add(entry.url);
                              return next;
                            });
                          }}
                          className="accent-emerald-500"
                        />
                        <span className="font-mono text-[10px] text-zinc-500">
                          #{entry.index}
                        </span>
                        <span className="flex-1 truncate">{entry.title}</span>
                        {entry.duration_sec > 0 && (
                          <span className="font-mono text-[10px] text-zinc-500">
                            {formatDuration(entry.duration_sec)}
                          </span>
                        )}
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Mode Selector (ABR vs Single vs Audio) */}
          <div>
            <div className="mb-2 font-mono text-[11px] uppercase tracking-wider text-zinc-500">
              Download Strategy
            </div>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setMode("abr")}
                className={`flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition ${
                  mode === "abr"
                    ? "border-emerald-500 bg-emerald-500/10"
                    : "border-zinc-200 hover:border-zinc-400 dark:border-zinc-800 dark:hover:border-zinc-700"
                }`}
              >
                <div className="flex items-center gap-1.5 text-xs font-semibold">
                  <Layers className="h-3.5 w-3.5 text-emerald-500" />
                  <span>Adaptive ABR</span>
                </div>
                <span className="text-[11px] text-zinc-500">
                  Multi-bitrate HLS ladder
                </span>
              </button>

              <button
                type="button"
                onClick={() => setMode("single")}
                className={`flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition ${
                  mode === "single"
                    ? "border-zinc-900 bg-zinc-900/5 dark:border-zinc-200 dark:bg-zinc-100/10"
                    : "border-zinc-200 hover:border-zinc-400 dark:border-zinc-800 dark:hover:border-zinc-700"
                }`}
              >
                <div className="flex items-center gap-1.5 text-xs font-semibold">
                  <Film className="h-3.5 w-3.5" />
                  <span>Single File</span>
                </div>
                <span className="text-[11px] text-zinc-500">
                  Best or custom format
                </span>
              </button>

              <button
                type="button"
                onClick={() => setMode("audio")}
                className={`flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition ${
                  mode === "audio"
                    ? "border-zinc-900 bg-zinc-900/5 dark:border-zinc-200 dark:bg-zinc-100/10"
                    : "border-zinc-200 hover:border-zinc-400 dark:border-zinc-800 dark:hover:border-zinc-700"
                }`}
              >
                <div className="flex items-center gap-1.5 text-xs font-semibold">
                  <Music className="h-3.5 w-3.5" />
                  <span>Audio Only</span>
                </div>
                <span className="text-[11px] text-zinc-500">
                  M4A, MP3, or Opus
                </span>
              </button>
            </div>
          </div>

          {/* Mode-Specific Controls */}
          {mode === "abr" && (
            <div className="space-y-3 rounded-xl border border-zinc-200 p-3.5 dark:border-zinc-800">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[11px] uppercase tracking-wider text-zinc-500">
                  ABR Bitrate Ladder
                </span>
                <span className="text-[11px] text-zinc-500">
                  Copies native H.264 rungs or encodes missing tiers
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {LADDER_OPTIONS.map((h) => {
                  const active = ladder.includes(h);
                  return (
                    <button
                      key={h}
                      type="button"
                      onClick={() => toggleLadderHeight(h)}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 font-mono text-xs font-medium transition ${
                        active
                          ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                          : "border-zinc-200 text-zinc-500 hover:border-zinc-400 dark:border-zinc-800"
                      }`}
                    >
                      {active && <Check className="h-3 w-3" />}
                      {h}p
                    </button>
                  );
                })}
              </div>
              <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400">
                <input
                  type="checkbox"
                  checked={keepFlatMp4}
                  onChange={(e) => setKeepFlatMp4(e.target.checked)}
                  className="accent-emerald-500"
                />
                <span>Also remux a direct MP4 file alongside HLS for raw downloads</span>
              </label>
            </div>
          )}

          {mode === "single" && (
            <div className="space-y-3 rounded-xl border border-zinc-200 p-3.5 dark:border-zinc-800">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[11px] uppercase tracking-wider text-zinc-500">
                  Container & Stream Picker
                </span>
                <div className="flex gap-1">
                  {(["mp4", "mkv", "webm"] as const).map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setContainer(c)}
                      className={`rounded-md border px-2 py-0.5 font-mono text-[11px] uppercase ${
                        container === c
                          ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950"
                          : "border-zinc-300 text-zinc-500 dark:border-zinc-700"
                      }`}
                    >
                      {c}
                    </button>
                  ))}
                </div>
              </div>

              {probe && !probe.is_playlist && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <div className="mb-1 text-[11px] font-medium text-zinc-500">
                      Video Stream ({probe.video_formats?.length || 0})
                    </div>
                    <select
                      value={selectedVideoFmt}
                      onChange={(e) => setSelectedVideoFmt(e.target.value)}
                      className="w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-2 font-mono text-xs dark:border-zinc-700 dark:bg-zinc-900"
                    >
                      <option value="">Auto Best Video</option>
                      {(probe.video_formats || []).map((f) => (
                        <option key={f.format_id} value={f.format_id}>
                          {f.height}p{f.fps ? `@${Math.round(f.fps)}` : ""} · {f.vcodec.split(".")[0]} ·{" "}
                          {formatBitrate(Math.round(f.tbr))}
                          {f.filesize ? ` · ${formatBytes(f.filesize)}` : ""}
                        </option>
                      ))}
                      {(probe.muxed_formats || []).map((f) => (
                        <option key={`m-${f.format_id}`} value={f.format_id}>
                          [Muxed] {f.height}p · {f.ext} · {formatBitrate(Math.round(f.tbr))}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <div className="mb-1 text-[11px] font-medium text-zinc-500">
                      Audio Stream ({probe.audio_formats?.length || 0})
                    </div>
                    <select
                      value={selectedAudioFmt}
                      onChange={(e) => setSelectedAudioFmt(e.target.value)}
                      className="w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-2 font-mono text-xs dark:border-zinc-700 dark:bg-zinc-900"
                    >
                      <option value="">Auto Best Audio</option>
                      {(probe.audio_formats || []).map((f) => (
                        <option key={f.format_id} value={f.format_id}>
                          {f.acodec} · {formatBitrate(Math.round(f.abr || f.tbr))}
                          {f.language ? ` (${f.language})` : ""}
                          {f.filesize ? ` · ${formatBytes(f.filesize)}` : ""}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}
            </div>
          )}

          {mode === "audio" && (
            <div className="flex items-center justify-between rounded-xl border border-zinc-200 p-3.5 dark:border-zinc-800">
              <span className="font-mono text-[11px] uppercase tracking-wider text-zinc-500">
                Audio Output Codec
              </span>
              <div className="flex gap-1.5">
                {(["m4a", "mp3", "opus"] as const).map((af) => (
                  <button
                    key={af}
                    type="button"
                    onClick={() => setAudioFormat(af)}
                    className={`rounded-lg border px-2.5 py-1 font-mono text-xs uppercase ${
                      audioFormat === af
                        ? "border-emerald-500 bg-emerald-500/15 text-emerald-500"
                        : "border-zinc-300 text-zinc-500 dark:border-zinc-700"
                    }`}
                  >
                    {af}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Cookie Vault Selector + Trim + Postprocessing */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wider text-zinc-500">
                <Cookie className="h-3 w-3" /> Cookie Profile
              </label>
              <select
                value={cookieProfileId}
                onChange={(e) => setCookieProfileId(e.target.value)}
                className="w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-900"
              >
                <option value="">Auto-match by domain ({cookieProfiles.length} saved)</option>
                <option value="none">Do not send cookies</option>
                {cookieProfiles.map((cp) => (
                  <option key={cp.id} value={cp.id}>
                    {cp.label} ({cp.primary_domain})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col justify-end gap-2">
              <div className="flex flex-wrap gap-3 text-xs text-zinc-600 dark:text-zinc-400">
                <label className="flex cursor-pointer items-center gap-1.5" title="Download all available languages and embed directly inside video metadata">
                  <input
                    type="checkbox"
                    checked={embedSubtitles}
                    onChange={(e) => setEmbedSubtitles(e.target.checked)}
                    className="accent-emerald-500"
                  />
                  <span>
                    Subtitles
                    {probe?.subtitles?.length ? ` (${probe.subtitles.length})` : " (All langs)"}
                  </span>
                </label>
                {embedSubtitles && (
                  <label className="flex cursor-pointer items-center gap-1.5" title="Include automatic speech-recognized captions alongside manual subtitles">
                    <input
                      type="checkbox"
                      checked={autoSubtitles}
                      onChange={(e) => setAutoSubtitles(e.target.checked)}
                      className="accent-emerald-500"
                    />
                    <span>Auto-CC</span>
                  </label>
                )}
                <label className="flex cursor-pointer items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={embedChapters}
                    onChange={(e) => setEmbedChapters(e.target.checked)}
                    className="accent-emerald-500"
                  />
                  <span>Chapters</span>
                </label>
                <label className="flex cursor-pointer items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={sponsorblock}
                    onChange={(e) => setSponsorblock(e.target.checked)}
                    className="accent-emerald-500"
                  />
                  <Sparkles className="h-3 w-3" />
                  <span>SponsorBlock</span>
                </label>
                <button
                  type="button"
                  onClick={() => setShowTrim((s) => !s)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-zinc-700 hover:underline dark:text-zinc-300"
                >
                  <Scissors className="h-3 w-3" /> Trim
                </button>
              </div>
            </div>
          </div>

          {showTrim && (
            <div className="grid grid-cols-2 gap-3 rounded-xl border border-zinc-200 p-3 dark:border-zinc-800">
              <div>
                <label className="mb-1 block font-mono text-[10px] uppercase text-zinc-500">
                  Start (e.g. 0:30)
                </label>
                <input
                  type="text"
                  value={trimStart}
                  onChange={(e) => setTrimStart(e.target.value)}
                  placeholder="0:00"
                  className="w-full rounded-lg border border-zinc-300 bg-zinc-50 px-2.5 py-1.5 font-mono text-xs dark:border-zinc-800 dark:bg-zinc-900"
                />
              </div>
              <div>
                <label className="mb-1 block font-mono text-[10px] uppercase text-zinc-500">
                  End (e.g. 2:15)
                </label>
                <input
                  type="text"
                  value={trimEnd}
                  onChange={(e) => setTrimEnd(e.target.value)}
                  placeholder="end"
                  className="w-full rounded-lg border border-zinc-300 bg-zinc-50 px-2.5 py-1.5 font-mono text-xs dark:border-zinc-800 dark:bg-zinc-900"
                />
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-zinc-200 bg-zinc-50 px-5 py-3.5 dark:border-zinc-800 dark:bg-zinc-900/40">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-3.5 py-2 text-xs font-medium text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleEnqueue}
            disabled={submitting || !url.trim()}
            className="inline-flex items-center gap-2 rounded-xl bg-zinc-950 px-5 py-2.5 text-xs font-semibold text-white transition hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white"
          >
            {submitting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            <span>
              {probe?.is_playlist
                ? `Queue ${selectedPlaylistUrls.size} Items`
                : mode === "abr"
                ? "Download ABR Pack"
                : "Start Download"}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
