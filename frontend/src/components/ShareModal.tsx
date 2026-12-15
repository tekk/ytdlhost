import { Check, Copy, Lock, Share2, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { apiFetch } from "../lib/api";
import { formatRelativeTime } from "../lib/formatters";
import type { MediaItem, ShareLinkItem } from "../types/api";
import { QrCodeSvg } from "./QrCodeSvg";

interface ShareModalProps {
  media: MediaItem | null;
  onClose: () => void;
}

export function ShareModal({ media, onClose }: ShareModalProps) {
  const [shares, setShares] = useState<ShareLinkItem[]>([]);
  const [customSlug, setCustomSlug] = useState("");
  const [password, setPassword] = useState("");
  const [expiresHours, setExpiresHours] = useState<string>("");
  const [allowDownload, setAllowDownload] = useState(true);
  const [creating, setCreating] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!media) return;
    apiFetch<ShareLinkItem[]>(`/api/shares?media_id=${media.id}`)
      .then(setShares)
      .catch(() => setShares([]));
  }, [media]);

  if (!media) return null;

  const fullUrl = (slug: string) => `${window.location.origin}/s/${slug}`;

  const handleCreate = async () => {
    setCreating(true);
    setError("");
    try {
      const created = await apiFetch<ShareLinkItem>("/api/shares", {
        method: "POST",
        body: JSON.stringify({
          media_id: media.id,
          custom_slug: customSlug.trim() || null,
          password: password || null,
          allow_download: allowDownload,
          expires_in_hours: expiresHours ? Number(expiresHours) : null,
        }),
      });
      setShares((prev) => [created, ...prev]);
      setCustomSlug("");
      setPassword("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create share link");
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async (id: string) => {
    await apiFetch(`/api/shares/${id}`, { method: "DELETE" });
    setShares((prev) => prev.filter((s) => s.id !== id));
  };

  const handleCopy = async (id: string, url: string) => {
    await navigator.clipboard.writeText(url);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const handleNativeShare = async (url: string) => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: media.title,
          url,
        });
      } catch {}
    } else {
      await navigator.clipboard.writeText(url);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-4">
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl border border-zinc-200 bg-white shadow-2xl sm:rounded-2xl dark:border-zinc-800 dark:bg-zinc-950">
        <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-3.5 dark:border-zinc-800">
          <div className="flex items-center gap-2">
            <Share2 className="h-4 w-4 text-emerald-500" />
            <h2 className="text-sm font-semibold">Share Media</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3 text-xs dark:border-zinc-800 dark:bg-zinc-900/50">
            <div className="line-clamp-1 font-semibold">{media.title}</div>
            <div className="mt-0.5 text-zinc-500">
              {media.has_abr ? "Adaptive ABR playback enabled on shared link" : "Direct stream"}
            </div>
          </div>

          {/* Create Share Form */}
          <div className="space-y-3 rounded-xl border border-zinc-200 p-3.5 dark:border-zinc-800">
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="mb-1 block font-mono text-[10px] uppercase text-zinc-500">
                  Custom Slug (optional)
                </label>
                <input
                  type="text"
                  value={customSlug}
                  onChange={(e) => setCustomSlug(e.target.value)}
                  placeholder="auto-generated"
                  className="w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-zinc-800 dark:bg-zinc-900"
                />
              </div>
              <div>
                <label className="mb-1 block font-mono text-[10px] uppercase text-zinc-500">
                  Expires
                </label>
                <select
                  value={expiresHours}
                  onChange={(e) => setExpiresHours(e.target.value)}
                  className="w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs dark:border-zinc-800 dark:bg-zinc-900"
                >
                  <option value="">Never</option>
                  <option value="1">1 hour</option>
                  <option value="24">24 hours</option>
                  <option value="168">7 days</option>
                  <option value="720">30 days</option>
                </select>
              </div>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Optional access password"
                className="flex-1 rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs dark:border-zinc-800 dark:bg-zinc-900"
              />
              <label className="flex cursor-pointer items-center gap-1.5 text-xs text-zinc-600 dark:text-zinc-400">
                <input
                  type="checkbox"
                  checked={allowDownload}
                  onChange={(e) => setAllowDownload(e.target.checked)}
                  className="accent-emerald-500"
                />
                <span>Allow file download</span>
              </label>
            </div>

            {error && <div className="text-xs text-red-500">{error}</div>}

            <button
              type="button"
              onClick={handleCreate}
              disabled={creating}
              className="w-full rounded-xl bg-zinc-950 py-2 text-xs font-semibold text-white transition hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white"
            >
              {creating ? "Generating link..." : "Create Share Link"}
            </button>
          </div>

          {/* Existing Share Links */}
          {shares.length > 0 && (
            <div className="space-y-2.5">
              <div className="font-mono text-[10px] uppercase tracking-wider text-zinc-500">
                Active Links ({shares.length})
              </div>
              {shares.map((s) => {
                const url = fullUrl(s.slug);
                return (
                  <div
                    key={s.id}
                    className="space-y-2.5 rounded-xl border border-zinc-200 p-3 dark:border-zinc-800"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <code className="truncate text-xs font-medium text-emerald-600 dark:text-emerald-400">
                            /s/{s.slug}
                          </code>
                          {s.has_password && <Lock className="h-3 w-3 text-zinc-500" />}
                        </div>
                        <div className="mt-0.5 font-mono text-[10px] text-zinc-500">
                          {s.view_count} views · {formatRelativeTime(s.created_at)}
                          {s.expires_at ? ` · exp ${formatRelativeTime(s.expires_at)}` : ""}
                        </div>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleCopy(s.id, url)}
                          className="rounded-lg border border-zinc-200 p-1.5 text-zinc-600 hover:border-zinc-400 dark:border-zinc-800 dark:text-zinc-300"
                          title="Copy link"
                        >
                          {copiedId === s.id ? (
                            <Check className="h-3.5 w-3.5 text-emerald-500" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                        </button>
                        {"share" in navigator && (
                          <button
                            type="button"
                            onClick={() => handleNativeShare(url)}
                            className="rounded-lg border border-zinc-200 p-1.5 text-zinc-600 hover:border-zinc-400 dark:border-zinc-800 dark:text-zinc-300"
                            title="Android / OS Share"
                          >
                            <Share2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleDelete(s.id)}
                          className="rounded-lg border border-zinc-200 p-1.5 text-zinc-500 hover:border-red-500/40 hover:text-red-500 dark:border-zinc-800"
                          title="Revoke share link"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <div className="flex justify-center pt-1">
                      <QrCodeSvg value={url} size={112} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
