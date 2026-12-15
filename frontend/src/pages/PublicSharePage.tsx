import { Download, Loader2, Lock } from "lucide-react";
import { FormEvent, useEffect, useState } from "react";
import { AbrPlayer } from "../components/AbrPlayer";
import { ModeBadge, ProviderGlyph } from "../components/Icons";
import { ThemeToggle } from "../components/ThemeToggle";
import { apiFetch } from "../lib/api";
import type { PublicSharePayload } from "../types/api";

export function PublicSharePage({ slug }: { slug: string }) {
  const [data, setData] = useState<PublicSharePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [password, setPassword] = useState("");
  const [unlocking, setUnlocking] = useState(false);

  useEffect(() => {
    setLoading(true);
    apiFetch<PublicSharePayload>(`/api/public/shares/${encodeURIComponent(slug)}`)
      .then((res) => {
        setData(res);
        setError("");
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Share unavailable"))
      .finally(() => setLoading(false));
  }, [slug]);

  const handleUnlock = async (e: FormEvent) => {
    e.preventDefault();
    setUnlocking(true);
    setError("");
    try {
      const res = await apiFetch<PublicSharePayload>(
        `/api/public/shares/${encodeURIComponent(slug)}/unlock`,
        {
          method: "POST",
          body: JSON.stringify({ password }),
        }
      );
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid password");
    } finally {
      setUnlocking(false);
    }
  };

  return (
    <div className="min-h-screen bg-zinc-50 px-4 py-6 text-zinc-950 dark:bg-zinc-950 dark:text-zinc-50">
      <div className="mx-auto max-w-4xl space-y-5">
        <header className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <img src="/icons/icon.svg" alt="ytdlhost" className="h-7 w-7 rounded-lg" />
            <span className="text-sm font-bold tracking-tight">ytdlhost · Shared Media</span>
          </div>
          <ThemeToggle compact />
        </header>

        {loading ? (
          <div className="flex items-center justify-center py-20">
            <Loader2 className="h-6 w-6 animate-spin text-zinc-500" />
          </div>
        ) : !data ? (
          <div className="rounded-2xl border border-zinc-200 bg-white p-10 text-center text-sm dark:border-zinc-800 dark:bg-zinc-900">
            {error || "This share link does not exist or has expired."}
          </div>
        ) : data.locked ? (
          <form
            onSubmit={handleUnlock}
            className="mx-auto max-w-sm space-y-4 rounded-2xl border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-900"
          >
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Lock className="h-4 w-4 text-emerald-500" />
              <span>Protected Share</span>
            </div>
            <div className="text-xs text-zinc-500">{data.title}</div>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter password"
              className="w-full rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 text-sm dark:border-zinc-800 dark:bg-zinc-950"
            />
            {error && <div className="text-xs text-red-500">{error}</div>}
            <button
              type="submit"
              disabled={unlocking}
              className="w-full rounded-xl bg-zinc-950 py-2 text-xs font-semibold text-white dark:bg-zinc-100 dark:text-zinc-950"
            >
              {unlocking ? "Unlocking..." : "Unlock Media"}
            </button>
          </form>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-1.5">
                  <ProviderGlyph badge={data.provider_badge} />
                  {data.media_type && (
                    <ModeBadge mode={data.media_type} height={data.height} />
                  )}
                </div>
                <h1 className="text-lg font-bold tracking-tight">{data.title}</h1>
                {data.uploader && (
                  <p className="text-xs text-zinc-500">{data.uploader}</p>
                )}
              </div>
              {data.download_url && (
                <a
                  href={data.download_url}
                  download
                  className="inline-flex items-center gap-2 rounded-xl bg-zinc-950 px-4 py-2 text-xs font-semibold text-white dark:bg-zinc-100 dark:text-zinc-950"
                >
                  <Download className="h-3.5 w-3.5" /> Download
                </a>
              )}
            </div>

            {data.stream_url && (
              <AbrPlayer
                title={data.title}
                artist={data.uploader}
                mediaType={data.media_type || "video"}
                streamUrl={data.stream_url}
                abrUrl={data.abr_url}
                posterUrl={data.thumbnail_url}
                subtitles={data.subtitles}
                chapters={data.chapters}
                tracks={data.tracks}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
