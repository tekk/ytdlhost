import {
  Download,
  Film,
  Grid2x2,
  HardDriveDownload,
  Heart,
  List,
  ListPlus,
  Loader2,
  Play,
  Search,
  Share2,
  Trash2,
  Users,
  WifiOff,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { AbrPlayer } from "../components/AbrPlayer";
import {
  ModeBadge,
  OfflineGlyph,
  ProviderGlyph,
  StorageGlyph,
} from "../components/Icons";
import { apiFetch } from "../lib/api";
import { formatBytes, formatDuration, formatRelativeTime } from "../lib/formatters";
import { removeMediaOffline, saveMediaOffline } from "../lib/offlineStore";
import type { MediaItem, MediaOwnerFacet, PlaylistSummary } from "../types/api";

interface LibraryPageProps {
  scope?: "own" | "others";
  items: MediaItem[];
  providers: Array<{ badge: string; count: number }>;
  owners?: MediaOwnerFacet[];
  playlists: PlaylistSummary[];
  offlineIds: Set<string>;
  selectedMediaId: string | null;
  onSelectMedia: (id: string | null) => void;
  onOpenShare: (media: MediaItem) => void;
  onQueryChange: (filters: {
    q: string;
    provider: string;
    mediaType: string;
    favorite: boolean;
    playlistId: string;
    ownerId: string;
  }) => void;
  onRefresh: () => void;
  onOfflineChanged: () => void;
  activePlaylistFilter: string;
  onClearPlaylistFilter: () => void;
}

export function LibraryPage({
  scope = "own",
  items,
  providers,
  owners = [],
  playlists,
  offlineIds,
  selectedMediaId,
  onSelectMedia,
  onOpenShare,
  onQueryChange,
  onRefresh,
  onOfflineChanged,
  activePlaylistFilter,
  onClearPlaylistFilter,
}: LibraryPageProps) {
  const [q, setQ] = useState("");
  const [provider, setProvider] = useState("");
  const [mediaType, setMediaType] = useState("");
  const [favorite, setFavorite] = useState(false);
  const [ownerId, setOwnerId] = useState("");
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [playlistTarget, setPlaylistTarget] = useState<MediaItem | null>(null);
  const [offlineTarget, setOfflineTarget] = useState<MediaItem | null>(null);
  const [offlineSavingPct, setOfflineSavingPct] = useState<number | null>(null);
  const [offlineDetail, setOfflineDetail] = useState("");

  useEffect(() => {
    const id = window.setTimeout(() => {
      onQueryChange({
        q,
        provider,
        mediaType,
        favorite,
        playlistId: activePlaylistFilter,
        ownerId,
      });
    }, 200);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, provider, mediaType, favorite, activePlaylistFilter, ownerId]);

  const activeMedia = selectedMediaId
    ? items.find((m) => m.id === selectedMediaId) || null
    : null;

  const toggleFavorite = async (item: MediaItem) => {
    await apiFetch(`/api/media/${item.id}`, {
      method: "PATCH",
      body: JSON.stringify({ is_favorite: !item.is_favorite }),
    });
    onRefresh();
  };

  const handleDelete = async (item: MediaItem) => {
    await apiFetch(`/api/media/${item.id}`, { method: "DELETE" });
    if (offlineIds.has(item.id)) {
      await removeMediaOffline(item.id);
      onOfflineChanged();
    }
    if (selectedMediaId === item.id) onSelectMedia(null);
    onRefresh();
  };

  const handleAddToPlaylist = async (playlistId: string, mediaId: string) => {
    await apiFetch(`/api/playlists/${playlistId}/items`, {
      method: "POST",
      body: JSON.stringify({ media_id: mediaId }),
    });
    setPlaylistTarget(null);
    onRefresh();
  };

  const triggerOfflineSave = async (
    item: MediaItem,
    variantPath?: string,
    qualityLabel?: string
  ) => {
    setOfflineSavingPct(1);
    setOfflineDetail("Preparing cache...");
    try {
      await saveMediaOffline(
        item,
        { variantPath, qualityLabel },
        (pct, detail) => {
          setOfflineSavingPct(pct);
          setOfflineDetail(detail);
        }
      );
      onOfflineChanged();
      setOfflineTarget(null);
    } catch (err) {
      setOfflineDetail(err instanceof Error ? err.message : "Failed caching");
    } finally {
      setOfflineSavingPct(null);
    }
  };

  return (
    <div className="space-y-4">
      {scope === "others" && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-200 bg-white px-4 py-3 dark:border-zinc-800 dark:bg-zinc-900/50">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl border border-emerald-500/40 bg-emerald-500/10 text-emerald-500">
              <Users className="h-4 w-4" />
            </div>
            <div>
              <h1 className="text-sm font-bold tracking-tight">Other Users&apos; Downloads</h1>
              <p className="text-[11px] text-zinc-500">
                Separate admin view of all media archived by other accounts
              </p>
            </div>
          </div>
          {owners.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setOwnerId("")}
                className={`rounded-lg border px-2.5 py-1 font-mono text-[11px] ${
                  ownerId === ""
                    ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950"
                    : "border-zinc-200 text-zinc-600 dark:border-zinc-800 dark:text-zinc-400"
                }`}
              >
                All ({owners.reduce((sum, o) => sum + o.count, 0)})
              </button>
              {owners.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => setOwnerId((cur) => (cur === o.id ? "" : o.id))}
                  className={`rounded-lg border px-2.5 py-1 font-mono text-[11px] ${
                    ownerId === o.id
                      ? "border-emerald-500 bg-emerald-500/15 text-emerald-500"
                      : "border-zinc-200 text-zinc-600 dark:border-zinc-800 dark:text-zinc-400"
                  }`}
                >
                  @{o.username} · {o.count}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Search + View Bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Semantic & fuzzy search across titles, creators, descriptions..."
            className="w-full rounded-xl border border-zinc-200 bg-white py-2.5 pl-10 pr-4 text-sm outline-none transition focus:border-emerald-500 dark:border-zinc-800 dark:bg-zinc-900"
          />
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setViewMode("grid")}
            className={`rounded-xl border p-2.5 ${
              viewMode === "grid"
                ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950"
                : "border-zinc-200 bg-white text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900"
            }`}
            title="Grid view"
          >
            <Grid2x2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setViewMode("list")}
            className={`rounded-xl border p-2.5 ${
              viewMode === "list"
                ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950"
                : "border-zinc-200 bg-white text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900"
            }`}
            title="Compact list view"
          >
            <List className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Filter Chips */}
      <div className="flex flex-wrap items-center gap-1.5">
        {[
          { id: "", label: "All" },
          { id: "abr", label: "ABR" },
          { id: "video", label: "Video" },
          { id: "audio", label: "Audio" },
        ].map((chip) => (
          <button
            key={chip.id || "all"}
            type="button"
            onClick={() => setMediaType(chip.id)}
            className={`rounded-lg border px-2.5 py-1 font-mono text-[11px] font-medium transition ${
              mediaType === chip.id
                ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950"
                : "border-zinc-200 bg-white text-zinc-600 hover:border-zinc-400 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400"
            }`}
          >
            {chip.label}
          </button>
        ))}

        <button
          type="button"
          onClick={() => setFavorite((f) => !f)}
          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 font-mono text-[11px] font-medium ${
            favorite
              ? "border-red-500/50 bg-red-500/10 text-red-500"
              : "border-zinc-200 bg-white text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400"
          }`}
        >
          <Heart className="h-3 w-3" /> Fav
        </button>

        {activePlaylistFilter && (
          <button
            type="button"
            onClick={onClearPlaylistFilter}
            className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 font-mono text-[11px] text-emerald-500"
          >
            <span>
              List: {playlists.find((p) => p.id === activePlaylistFilter)?.name || "Filtered"}
            </span>
            <X className="h-3 w-3" />
          </button>
        )}

        {providers.map((p) => (
          <button
            key={p.badge}
            type="button"
            onClick={() => setProvider((cur) => (cur === p.badge ? "" : p.badge))}
            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 font-mono text-[11px] ${
              provider === p.badge
                ? "border-emerald-500 bg-emerald-500/15 text-emerald-500"
                : "border-zinc-200 bg-white text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400"
            }`}
          >
            <span>{p.badge}</span>
            <span className="text-[10px] opacity-60">{p.count}</span>
          </button>
        ))}
      </div>

      {/* Empty State */}
      {items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-zinc-300 p-12 text-center dark:border-zinc-800">
          <Film className="mx-auto mb-2 h-7 w-7 text-zinc-400" />
          <div className="text-sm font-semibold">
            {scope === "others" ? "No downloads from other users yet" : "No media matches your view"}
          </div>
          <p className="mt-1 text-xs text-zinc-500">
            {scope === "others"
              ? "Videos downloaded by other accounts will appear here separately from your own library."
              : "Tap Capture URL or share a video link from Android to archive and stream."}
          </p>
        </div>
      ) : viewMode === "grid" ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((item) => {
            const isOffline = offlineIds.has(item.id);
            return (
              <div
                key={item.id}
                className="group flex flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white transition hover:border-zinc-400 dark:border-zinc-800 dark:bg-zinc-900/50 dark:hover:border-zinc-600"
              >
                <div
                  onClick={() => onSelectMedia(item.id)}
                  className="relative aspect-video cursor-pointer overflow-hidden bg-zinc-950"
                >
                  {item.thumbnail_url ? (
                    <img
                      src={item.thumbnail_url}
                      alt={item.title}
                      loading="lazy"
                      className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.02]"
                    />
                  ) : (
                    <div className="flex h-full items-center justify-center text-zinc-600">
                      <Film className="h-8 w-8" />
                    </div>
                  )}
                  <div className="absolute inset-0 flex items-center justify-center bg-black/0 opacity-0 transition group-hover:bg-black/30 group-hover:opacity-100">
                    <div className="flex h-11 w-11 items-center justify-center rounded-full bg-white text-zinc-950 shadow-lg">
                      <Play className="h-5 w-5 fill-current pl-0.5" />
                    </div>
                  </div>
                  <div className="absolute bottom-2 right-2 rounded bg-zinc-950/85 px-1.5 py-0.5 font-mono text-[10px] text-white">
                    {formatDuration(item.duration_sec)}
                  </div>
                </div>

                <div className="flex flex-1 flex-col justify-between space-y-3 p-3.5">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-1">
                      <ProviderGlyph badge={item.provider_badge} />
                      <ModeBadge mode={item.media_type} height={item.height} />
                      <StorageGlyph backend={item.storage_backend} />
                      {item.subtitles?.length > 0 && (
                        <span
                          className="rounded border border-zinc-200 bg-zinc-100 px-1.5 py-0.5 font-mono text-[10px] text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400"
                          title={`${item.subtitles.length} embedded subtitle language(s)`}
                        >
                          CC·{item.subtitles.length}
                        </span>
                      )}
                      {scope === "others" && item.owner_username && (
                        <span className="rounded border border-zinc-300 bg-zinc-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-zinc-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                          @{item.owner_username}
                        </span>
                      )}
                      {isOffline && <OfflineGlyph />}
                    </div>
                    <h3
                      onClick={() => onSelectMedia(item.id)}
                      className="line-clamp-2 cursor-pointer text-sm font-semibold leading-snug hover:text-emerald-600 dark:hover:text-emerald-400"
                    >
                      {item.title}
                    </h3>
                    <div className="flex items-center justify-between font-mono text-[10px] text-zinc-500">
                      <span className="truncate">{item.uploader || item.channel || "Unknown"}</span>
                      <span className="shrink-0">{formatBytes(item.total_size_bytes)}</span>
                    </div>
                  </div>

                  {/* Icon-driven quick actions */}
                  <div className="flex items-center justify-between border-t border-zinc-100 pt-2.5 dark:border-zinc-800/80">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => toggleFavorite(item)}
                        className={`rounded-lg p-1.5 transition ${
                          item.is_favorite
                            ? "text-red-500"
                            : "text-zinc-400 hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                        }`}
                        title="Favorite"
                      >
                        <Heart className={`h-3.5 w-3.5 ${item.is_favorite ? "fill-current" : ""}`} />
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenShare(item)}
                        className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                        title="Share link"
                      >
                        <Share2 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setOfflineTarget(item)}
                        className={`rounded-lg p-1.5 ${
                          isOffline
                            ? "text-emerald-500"
                            : "text-zinc-400 hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                        }`}
                        title="Store locally on device (offline)"
                      >
                        <WifiOff className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setPlaylistTarget(item)}
                        className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                        title="Add to playlist"
                      >
                        <ListPlus className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="flex items-center gap-1">
                      {item.download_url && (
                        <a
                          href={item.download_url}
                          download
                          className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                          title="Download raw file"
                        >
                          <HardDriveDownload className="h-3.5 w-3.5" />
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDelete(item)}
                        className="rounded-lg p-1.5 text-zinc-400 hover:bg-red-500/10 hover:text-red-500"
                        title="Delete media"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="divide-y divide-zinc-200 overflow-hidden rounded-2xl border border-zinc-200 bg-white dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-900/50">
          {items.map((item) => (
            <div
              key={item.id}
              className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-zinc-50 dark:hover:bg-zinc-900"
            >
              <div
                onClick={() => onSelectMedia(item.id)}
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-3"
              >
                {item.thumbnail_url && (
                  <img
                    src={item.thumbnail_url}
                    alt=""
                    className="h-10 w-16 shrink-0 rounded-md object-cover"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{item.title}</div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-zinc-500">
                    <ProviderGlyph badge={item.provider_badge} />
                    <ModeBadge mode={item.media_type} height={item.height} />
                    {item.subtitles?.length > 0 && (
                      <span className="rounded border border-zinc-200 px-1.5 py-0.5 text-[10px] text-zinc-600 dark:border-zinc-800 dark:text-zinc-400">
                        CC·{item.subtitles.length}
                      </span>
                    )}
                    {scope === "others" && item.owner_username && (
                      <span className="rounded border border-zinc-300 px-1.5 py-0.5 text-[10px] text-zinc-600 dark:border-zinc-700 dark:text-zinc-300">
                        @{item.owner_username}
                      </span>
                    )}
                    <span>{formatDuration(item.duration_sec)}</span>
                    <span>{formatBytes(item.total_size_bytes)}</span>
                    <span>{formatRelativeTime(item.created_at)}</span>
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => onOpenShare(item)}
                  className="rounded-lg p-1.5 text-zinc-500 hover:text-zinc-950 dark:hover:text-white"
                >
                  <Share2 className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setOfflineTarget(item)}
                  className={`rounded-lg p-1.5 ${
                    offlineIds.has(item.id) ? "text-emerald-500" : "text-zinc-500"
                  }`}
                >
                  <WifiOff className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(item)}
                  className="rounded-lg p-1.5 text-zinc-500 hover:text-red-500"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Theater / Player Modal */}
      {activeMedia && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-2 backdrop-blur-sm sm:p-6">
          <div className="flex max-h-[94vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-zinc-800 bg-white shadow-2xl dark:bg-zinc-950">
            <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
              <div className="flex min-w-0 items-center gap-2">
                <ProviderGlyph badge={activeMedia.provider_badge} />
                <ModeBadge mode={activeMedia.media_type} height={activeMedia.height} />
                {scope === "others" && activeMedia.owner_username && (
                  <span className="rounded border border-zinc-300 px-1.5 py-0.5 font-mono text-[10px] text-zinc-700 dark:border-zinc-700 dark:text-zinc-300">
                    @{activeMedia.owner_username}
                  </span>
                )}
                <h2 className="truncate text-sm font-semibold">{activeMedia.title}</h2>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onOpenShare(activeMedia)}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 px-2.5 py-1.5 text-xs font-medium dark:border-zinc-800"
                >
                  <Share2 className="h-3.5 w-3.5" /> Share
                </button>
                <button
                  type="button"
                  onClick={() => setOfflineTarget(activeMedia)}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 px-2.5 py-1.5 text-xs font-medium dark:border-zinc-800"
                >
                  <WifiOff className="h-3.5 w-3.5" /> Offline
                </button>
                {activeMedia.download_url && (
                  <a
                    href={activeMedia.download_url}
                    download
                    className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 px-2.5 py-1.5 text-xs font-medium dark:border-zinc-800"
                  >
                    <Download className="h-3.5 w-3.5" /> Save
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => onSelectMedia(null)}
                  className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-900"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
              <AbrPlayer
                mediaId={activeMedia.id}
                title={activeMedia.title}
                artist={activeMedia.uploader || activeMedia.channel}
                mediaType={activeMedia.media_type}
                streamUrl={activeMedia.stream_url}
                abrUrl={activeMedia.abr_url}
                posterUrl={activeMedia.thumbnail_url}
                subtitles={(activeMedia.subtitles || []).map((s) => ({
                  lang: s.lang,
                  label: s.label,
                  auto: s.auto,
                  url: `/api/media/${activeMedia.id}/subtitles/${s.file.split("/").pop()}`,
                }))}
                chapters={activeMedia.chapters}
                tracks={activeMedia.tracks}
                onSubtitlesSynced={onRefresh}
              />

              <div className="rounded-xl border border-zinc-200 p-4 text-xs dark:border-zinc-800">
                <div className="flex flex-wrap items-center justify-between gap-2 text-zinc-500">
                  <span>
                    Uploader: <strong className="text-zinc-900 dark:text-zinc-100">{activeMedia.uploader || "—"}</strong>
                    {activeMedia.owner_username && (
                      <span className="ml-2 font-mono text-[11px] text-zinc-500">
                        · Archived by @{activeMedia.owner_username}
                      </span>
                    )}
                  </span>
                  <span className="font-mono">
                    {formatBytes(activeMedia.total_size_bytes)} · {activeMedia.storage_backend.toUpperCase()}
                  </span>
                </div>
                {activeMedia.description && (
                  <p className="mt-2.5 whitespace-pre-wrap text-zinc-600 dark:text-zinc-400">
                    {activeMedia.description.slice(0, 800)}
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Offline Quality Picker Modal */}
      {offlineTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-sm space-y-4 rounded-2xl border border-zinc-200 bg-white p-5 shadow-2xl dark:border-zinc-800 dark:bg-zinc-950">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <WifiOff className="h-4 w-4 text-emerald-500" />
                <span>Store Locally on Device</span>
              </div>
              <button
                type="button"
                onClick={() => setOfflineTarget(null)}
                className="rounded-lg p-1 text-zinc-500"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-zinc-500">
              Cache media inside this browser/PWA for airplane-mode offline playback.
            </p>

            {offlineSavingPct !== null ? (
              <div className="space-y-2 py-3">
                <div className="flex items-center gap-2 text-xs font-medium">
                  <Loader2 className="h-4 w-4 animate-spin text-emerald-500" />
                  <span>{offlineDetail}</span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
                  <div
                    className="h-full bg-emerald-500 transition-all"
                    style={{ width: `${offlineSavingPct}%` }}
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                {offlineTarget.has_abr &&
                  (offlineTarget.tracks || [])
                    .filter((t) => t.track_type === "abr_variant")
                    .map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() =>
                          triggerOfflineSave(offlineTarget, t.file_path, t.label)
                        }
                        className="flex w-full items-center justify-between rounded-xl border border-zinc-200 px-3.5 py-2.5 text-xs hover:border-emerald-500 dark:border-zinc-800"
                      >
                        <span className="font-semibold">ABR {t.label}</span>
                        <span className="font-mono text-zinc-500">
                          {formatBytes(t.size_bytes)}
                        </span>
                      </button>
                    ))}
                {(!offlineTarget.has_abr || offlineTarget.has_download_file) && (
                  <button
                    type="button"
                    onClick={() =>
                      triggerOfflineSave(
                        offlineTarget,
                        "flat",
                        offlineTarget.height ? `${offlineTarget.height}p` : "Original"
                      )
                    }
                    className="flex w-full items-center justify-between rounded-xl border border-zinc-200 px-3.5 py-2.5 text-xs hover:border-emerald-500 dark:border-zinc-800"
                  >
                    <span className="font-semibold">Original Direct File</span>
                    <span className="font-mono text-zinc-500">
                      {formatBytes(offlineTarget.total_size_bytes)}
                    </span>
                  </button>
                )}
                {offlineIds.has(offlineTarget.id) && (
                  <button
                    type="button"
                    onClick={async () => {
                      await removeMediaOffline(offlineTarget.id);
                      onOfflineChanged();
                      setOfflineTarget(null);
                    }}
                    className="w-full rounded-xl border border-red-500/40 bg-red-500/10 py-2 text-xs font-semibold text-red-500"
                  >
                    Remove Offline Copy
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Playlist Picker Modal */}
      {playlistTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-sm space-y-3 rounded-2xl border border-zinc-200 bg-white p-5 shadow-2xl dark:border-zinc-800 dark:bg-zinc-950">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold">Add to Playlist</span>
              <button
                type="button"
                onClick={() => setPlaylistTarget(null)}
                className="rounded-lg p-1 text-zinc-500"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {playlists.length === 0 ? (
              <p className="text-xs text-zinc-500">Create a playlist first in the Lists tab.</p>
            ) : (
              <div className="space-y-1.5">
                {playlists.map((pl) => (
                  <button
                    key={pl.id}
                    type="button"
                    onClick={() => handleAddToPlaylist(pl.id, playlistTarget.id)}
                    className="flex w-full items-center justify-between rounded-xl border border-zinc-200 px-3 py-2 text-xs hover:border-emerald-500 dark:border-zinc-800"
                  >
                    <span className="font-medium">{pl.name}</span>
                    <span className="font-mono text-[10px] text-zinc-500">
                      {pl.item_count} items
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
