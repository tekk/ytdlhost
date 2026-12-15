import {
  Activity,
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  RotateCcw,
  Trash2,
  XCircle,
} from "lucide-react";
import { apiFetch } from "../lib/api";
import { formatBytes, formatDuration, formatRelativeTime, formatSpeed } from "../lib/formatters";
import type { DownloadJobItem } from "../types/api";
import { ModeBadge } from "../components/Icons";

interface QueuePageProps {
  jobs: DownloadJobItem[];
  onRefresh: () => void;
  onOpenMedia: (mediaId: string) => void;
}

export function QueuePage({ jobs, onRefresh, onOpenMedia }: QueuePageProps) {
  const handleCancel = async (id: string) => {
    await apiFetch(`/api/jobs/${id}/cancel`, { method: "POST" });
    onRefresh();
  };

  const handleRetry = async (id: string) => {
    await apiFetch(`/api/jobs/${id}/retry`, { method: "POST" });
    onRefresh();
  };

  const handleDelete = async (id: string) => {
    await apiFetch(`/api/jobs/${id}`, { method: "DELETE" });
    onRefresh();
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-bold tracking-tight">Download Queue</h1>
          <p className="text-xs text-zinc-500">
            Live SSE progress across yt-dlp extraction &amp; Adaptive Bitrate encoding
          </p>
        </div>
        <span className="rounded-full border border-zinc-200 px-2.5 py-1 font-mono text-[11px] text-zinc-500 dark:border-zinc-800">
          {jobs.length} jobs
        </span>
      </div>

      {jobs.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-zinc-300 p-12 text-center dark:border-zinc-800">
          <Activity className="mx-auto mb-2 h-6 w-6 text-zinc-400" />
          <div className="text-sm font-medium">Queue is idle</div>
          <p className="mt-1 text-xs text-zinc-500">
            Share any link from Android or click Capture URL to start downloading.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {jobs.map((job) => {
            const isActive = [
              "queued",
              "probing",
              "downloading",
              "muxing",
              "transcoding_abr",
              "uploading",
            ].includes(job.status);

            return (
              <div
                key={job.id}
                className="rounded-xl border border-zinc-200 bg-white p-3.5 dark:border-zinc-800 dark:bg-zinc-900/50"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 flex-1 gap-3">
                    {job.thumbnail_url && (
                      <img
                        src={job.thumbnail_url}
                        alt=""
                        className="h-14 w-24 shrink-0 rounded-lg border border-zinc-200 object-cover dark:border-zinc-800"
                      />
                    )}
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <ModeBadge mode={job.mode} />
                        <span
                          className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase ${
                            job.status === "completed"
                              ? "bg-emerald-500/15 text-emerald-500"
                              : job.status === "failed"
                              ? "bg-red-500/15 text-red-500"
                              : job.status === "cancelled"
                              ? "bg-zinc-500/15 text-zinc-500"
                              : "bg-zinc-200 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200"
                          }`}
                        >
                          {job.status === "completed" && <CheckCircle2 className="h-2.5 w-2.5" />}
                          {job.status === "failed" && <AlertCircle className="h-2.5 w-2.5" />}
                          {job.status}
                        </span>
                        <span className="font-mono text-[10px] text-zinc-500">
                          {formatRelativeTime(job.created_at)}
                        </span>
                      </div>
                      <div className="truncate text-sm font-semibold">{job.title}</div>
                      <div className="truncate font-mono text-[11px] text-zinc-500">
                        {job.phase_detail}
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {job.media_id && (
                      <button
                        type="button"
                        onClick={() => onOpenMedia(job.media_id!)}
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-medium text-emerald-500 hover:bg-emerald-500/20"
                      >
                        <ExternalLink className="h-3 w-3" /> Play
                      </button>
                    )}
                    {isActive && (
                      <button
                        type="button"
                        onClick={() => handleCancel(job.id)}
                        className="rounded-lg border border-zinc-200 p-1.5 text-zinc-500 hover:text-red-500 dark:border-zinc-800"
                        title="Cancel job"
                      >
                        <XCircle className="h-4 w-4" />
                      </button>
                    )}
                    {(job.status === "failed" || job.status === "cancelled") && (
                      <button
                        type="button"
                        onClick={() => handleRetry(job.id)}
                        className="rounded-lg border border-zinc-200 p-1.5 text-zinc-500 hover:text-emerald-500 dark:border-zinc-800"
                        title="Retry job"
                      >
                        <RotateCcw className="h-4 w-4" />
                      </button>
                    )}
                    {!isActive && (
                      <button
                        type="button"
                        onClick={() => handleDelete(job.id)}
                        className="rounded-lg border border-zinc-200 p-1.5 text-zinc-500 hover:text-red-500 dark:border-zinc-800"
                        title="Remove from history"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>

                {isActive && (
                  <div className="mt-3 space-y-1">
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
                      <div
                        className="h-full bg-emerald-500 transition-all duration-300"
                        style={{ width: `${Math.min(100, Math.max(2, job.progress))}%` }}
                      />
                    </div>
                    <div className="flex justify-between font-mono text-[10px] text-zinc-500">
                      <span>{job.progress.toFixed(1)}%</span>
                      <span>
                        {job.downloaded_bytes ? formatBytes(job.downloaded_bytes) : ""}
                        {job.total_bytes ? ` / ${formatBytes(job.total_bytes)}` : ""}
                        {job.speed_bps ? ` · ${formatSpeed(job.speed_bps)}` : ""}
                        {job.eta_sec ? ` · ETA ${formatDuration(job.eta_sec)}` : ""}
                      </span>
                    </div>
                  </div>
                )}

                {job.error_message && (
                  <div className="mt-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-1.5 font-mono text-[11px] text-red-500">
                    {job.error_message}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
