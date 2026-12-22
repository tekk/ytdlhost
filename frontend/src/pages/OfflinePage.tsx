import { Play, Trash2, WifiOff, X } from "lucide-react";
import { useEffect, useState } from "react";
import { AbrPlayer } from "../components/AbrPlayer";
import { ProviderGlyph } from "../components/Icons";
import { formatBytes, formatRelativeTime } from "../lib/formatters";
import {
  getStorageQuota,
  OfflineCachedEntry,
  removeMediaOffline,
} from "../lib/offlineStore";

interface OfflinePageProps {
  entries: OfflineCachedEntry[];
  onRefresh: () => void;
}

export function OfflinePage({ entries, onRefresh }: OfflinePageProps) {
  const [quota, setQuota] = useState<{ usage: number; quota: number } | null>(null);
  const [playingEntry, setPlayingEntry] = useState<OfflineCachedEntry | null>(null);

  useEffect(() => {
    getStorageQuota().then(setQuota);
  }, [entries]);

  const totalCachedBytes = entries.reduce((acc, e) => acc + (e.cachedBytes || 0), 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold tracking-tight">Device Offline Vault</h1>
          <p className="text-xs text-zinc-500">
            Media cached locally inside your Android PWA / browser for offline playback
          </p>
        </div>
        <div className="rounded-xl border border-zinc-200 px-3 py-1.5 font-mono text-[11px] text-zinc-600 dark:border-zinc-800 dark:text-zinc-400">
          Cached: {formatBytes(totalCachedBytes)}
          {quota ? ` · Free quota ${formatBytes(quota.quota - quota.usage)}` : ""}
        </div>
      </div>

      {entries.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-zinc-300 p-12 text-center dark:border-zinc-800">
          <WifiOff className="mx-auto mb-2 h-7 w-7 text-zinc-400" />
          <div className="text-sm font-semibold">No offline media cached on this device</div>
          <p className="mt-1 text-xs text-zinc-500">
            Tap the offline glyph on any item in Library to store a quality rung locally on your phone.
          </p>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {entries.map((entry) => (
            <div
              key={entry.mediaId}
              className="flex flex-col justify-between rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900/50"
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <ProviderGlyph badge={entry.item.provider_badge} />
                  <span className="rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-emerald-500">
                    {entry.qualityLabel}
                  </span>
                </div>
                <div className="line-clamp-2 text-sm font-semibold">{entry.item.title}</div>
                <div className="font-mono text-[10px] text-zinc-500">
                  {formatBytes(entry.cachedBytes)} · saved {formatRelativeTime(entry.savedAt)}
                </div>
              </div>
              <div className="mt-4 flex items-center justify-between border-t border-zinc-100 pt-3 dark:border-zinc-800">
                <button
                  type="button"
                  onClick={() => setPlayingEntry(entry)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-950 px-3 py-1.5 text-xs font-semibold text-white dark:bg-zinc-100 dark:text-zinc-950"
                >
                  <Play className="h-3 w-3 fill-current" /> Play Offline
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await removeMediaOffline(entry.mediaId);
                    onRefresh();
                  }}
                  className="rounded-lg p-1.5 text-zinc-400 hover:text-red-500"
                  title="Delete from device"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {playingEntry && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 backdrop-blur-sm">
          <div className="w-full max-w-3xl overflow-hidden rounded-2xl border border-zinc-800 bg-white p-4 shadow-2xl dark:bg-zinc-950">
            <div className="mb-3 flex items-center justify-between">
              <div className="truncate text-sm font-semibold">{playingEntry.item.title}</div>
              <button
                type="button"
                onClick={() => setPlayingEntry(null)}
                className="rounded-lg p-1.5 text-zinc-500"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <AbrPlayer
              mediaId={playingEntry.item.id}
              title={playingEntry.item.title}
              artist={playingEntry.item.uploader}
              mediaType={playingEntry.item.media_type}
              streamUrl={playingEntry.item.stream_url}
              abrUrl={playingEntry.item.abr_url}
              posterUrl={playingEntry.item.thumbnail_url}
              subtitles={(playingEntry.item.subtitles || []).map((s) => ({
                lang: s.lang,
                label: s.label,
                auto: s.auto,
                url: `/api/media/${playingEntry.item.id}/subtitles/${s.file.split("/").pop()}`,
              }))}
              chapters={playingEntry.item.chapters}
            />
          </div>
        </div>
      )}
    </div>
  );
}
