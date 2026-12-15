import {
  ArrowLeft,
  ArrowRight,
  Check,
  Cloud,
  Cpu,
  HardDrive,
  Layers,
  Loader2,
  Shield,
  Sparkles,
} from "lucide-react";
import { useState } from "react";
import { ProtocolBadge } from "../components/Icons";
import { ThemeToggle } from "../components/ThemeToggle";
import { apiFetch } from "../lib/api";
import { formatBytes } from "../lib/formatters";
import type { SystemStatus, UserProfile } from "../types/api";

interface SetupWizardProps {
  status: SystemStatus | null;
  onComplete: (user: UserProfile) => void;
}

export function SetupWizard({ status, onComplete }: SetupWizardProps) {
  const [step, setStep] = useState(1);
  const [siteName, setSiteName] = useState("ytdlhost");
  const [username, setUsername] = useState("admin");
  const [displayName, setDisplayName] = useState("Admin");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  const [storageBackend, setStorageBackend] = useState<"local" | "s3">("local");
  const [s3Endpoint, setS3Endpoint] = useState("");
  const [s3Bucket, setS3Bucket] = useState("ytdlhost");
  const [s3Region, setS3Region] = useState("us-east-1");
  const [s3Prefix, setS3Prefix] = useState("media");
  const [s3AccessKey, setS3AccessKey] = useState("");
  const [s3SecretKey, setS3SecretKey] = useState("");
  const [s3PathStyle, setS3PathStyle] = useState(true);
  const [testingStorage, setTestingStorage] = useState(false);
  const [storageTestResult, setStorageTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const [defaultMode, setDefaultMode] = useState<"abr" | "single" | "audio">("abr");
  const [abrLadder, setAbrLadder] = useState<number[]>([1080, 720, 480, 360]);
  const [maxConcurrent, setMaxConcurrent] = useState(2);
  const [keepFlatMp4, setKeepFlatMp4] = useState(true);

  const [embProvider, setEmbProvider] = useState<"local" | "openai">("local");
  const [embUrl, setEmbUrl] = useState("");
  const [embKey, setEmbKey] = useState("");
  const [embModel, setEmbModel] = useState("text-embedding-3-small");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const testStorage = async () => {
    setTestingStorage(true);
    setStorageTestResult(null);
    try {
      const res = await apiFetch<{
        ok: boolean;
        details?: { free_bytes?: number; bucket?: string };
        error?: string;
      }>("/api/setup/test-storage", {
        method: "POST",
        body: JSON.stringify({
          backend: storageBackend,
          s3_endpoint_url: s3Endpoint,
          s3_bucket: s3Bucket,
          s3_region: s3Region,
          s3_prefix: s3Prefix,
          s3_force_path_style: s3PathStyle,
          s3_access_key: s3AccessKey,
          s3_secret_key: s3SecretKey,
        }),
      });
      if (res.ok) {
        const extra = res.details?.free_bytes
          ? `Free space: ${formatBytes(res.details.free_bytes)}`
          : `Bucket "${res.details?.bucket || s3Bucket}" writable`;
        setStorageTestResult({ ok: true, message: `Connected · ${extra}` });
      } else {
        setStorageTestResult({ ok: false, message: res.error || "Storage check failed" });
      }
    } catch (err) {
      setStorageTestResult({
        ok: false,
        message: err instanceof Error ? err.message : "Test failed",
      });
    } finally {
      setTestingStorage(false);
    }
  };

  const handleFinish = async () => {
    setError("");
    if (password.length < 8) {
      setError("Password must be at least 8 characters");
      return;
    }
    if (password !== confirmPassword) {
      setError("Passwords do not match");
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch<{ ok: boolean; user: UserProfile }>(
        "/api/setup/complete",
        {
          method: "POST",
          body: JSON.stringify({
            username,
            display_name: displayName,
            password,
            site_name: siteName,
            storage: {
              backend: storageBackend,
              s3_endpoint_url: s3Endpoint,
              s3_bucket: s3Bucket,
              s3_region: s3Region,
              s3_prefix: s3Prefix,
              s3_force_path_style: s3PathStyle,
              s3_access_key: s3AccessKey,
              s3_secret_key: s3SecretKey,
            },
            downloads: {
              default_mode: defaultMode,
              abr_ladder: abrLadder,
              max_concurrent: maxConcurrent,
              keep_flat_mp4_with_abr: keepFlatMp4,
            },
            embeddings: {
              provider: embProvider,
              api_url: embUrl,
              api_key: embKey,
              model: embModel,
            },
          }),
        }
      );
      onComplete(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Setup failed");
    } finally {
      setSubmitting(false);
    }
  };

  const stepsMeta = [
    { id: 1, label: "Account", icon: Shield },
    { id: 2, label: "Storage", icon: HardDrive },
    { id: 3, label: "Adaptive ABR", icon: Layers },
    { id: 4, label: "Search & Launch", icon: Cpu },
  ];

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-zinc-50 px-4 py-8 text-zinc-950 dark:bg-zinc-950 dark:text-zinc-50">
      <div className="mb-6 flex w-full max-w-xl items-center justify-between">
        <div className="flex items-center gap-2.5">
          <img src="/icons/icon.svg" alt="ytdlhost" className="h-8 w-8 rounded-lg" />
          <div>
            <div className="text-sm font-bold">ytdlhost Setup Wizard</div>
            <div className="font-mono text-[10px] text-zinc-500">
              First-run self-hosted configuration
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <ProtocolBadge protocol={status?.protocol || "HTTPS"} />
          <ThemeToggle compact />
        </div>
      </div>

      <div className="w-full max-w-xl overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-xl dark:border-zinc-800 dark:bg-zinc-900/60">
        {/* Stepper Header */}
        <div className="grid grid-cols-4 border-b border-zinc-200 bg-zinc-50/70 dark:border-zinc-800 dark:bg-zinc-950/60">
          {stepsMeta.map((s) => {
            const Icon = s.icon;
            const active = step === s.id;
            const done = step > s.id;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => s.id < step && setStep(s.id)}
                className={`flex items-center justify-center gap-1.5 border-b-2 px-2 py-3 text-xs font-medium transition ${
                  active
                    ? "border-emerald-500 text-zinc-950 dark:text-white"
                    : done
                    ? "border-emerald-500/40 text-emerald-600 dark:text-emerald-400"
                    : "border-transparent text-zinc-400"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{s.label}</span>
              </button>
            );
          })}
        </div>

        <div className="space-y-5 p-6">
          {step === 1 && (
            <div className="space-y-4">
              <div>
                <h2 className="text-base font-semibold">Create Private Admin Account</h2>
                <p className="text-xs text-zinc-500">
                  Secures your media library, Android share target, and encrypted cookie vault.
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-mono text-[10px] uppercase text-zinc-500">
                    Instance Name
                  </label>
                  <input
                    type="text"
                    value={siteName}
                    onChange={(e) => setSiteName(e.target.value)}
                    className="w-full rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 text-sm dark:border-zinc-800 dark:bg-zinc-950"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-mono text-[10px] uppercase text-zinc-500">
                    Display Name
                  </label>
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className="w-full rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 text-sm dark:border-zinc-800 dark:bg-zinc-950"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block font-mono text-[10px] uppercase text-zinc-500">
                  Username
                </label>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="w-full rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 text-sm dark:border-zinc-800 dark:bg-zinc-950"
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-mono text-[10px] uppercase text-zinc-500">
                    Password (min 8 chars)
                  </label>
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 text-sm dark:border-zinc-800 dark:bg-zinc-950"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-mono text-[10px] uppercase text-zinc-500">
                    Confirm Password
                  </label>
                  <input
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="w-full rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 text-sm dark:border-zinc-800 dark:bg-zinc-950"
                  />
                </div>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <div>
                <h2 className="text-base font-semibold">Media Storage Backend</h2>
                <p className="text-xs text-zinc-500">
                  Optimized for Synology NAS volumes, NFS shares, and S3-compatible buckets.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setStorageBackend("local");
                    setStorageTestResult(null);
                  }}
                  className={`flex flex-col items-start gap-1 rounded-xl border p-3.5 text-left ${
                    storageBackend === "local"
                      ? "border-emerald-500 bg-emerald-500/10"
                      : "border-zinc-200 dark:border-zinc-800"
                  }`}
                >
                  <HardDrive className="h-4 w-4 text-emerald-500" />
                  <div className="text-xs font-semibold">Local / NFS Volume</div>
                  <div className="text-[11px] text-zinc-500">Atomic EXDEV-safe writes</div>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStorageBackend("s3");
                    setStorageTestResult(null);
                  }}
                  className={`flex flex-col items-start gap-1 rounded-xl border p-3.5 text-left ${
                    storageBackend === "s3"
                      ? "border-emerald-500 bg-emerald-500/10"
                      : "border-zinc-200 dark:border-zinc-800"
                  }`}
                >
                  <Cloud className="h-4 w-4 text-emerald-500" />
                  <div className="text-xs font-semibold">S3 / R2 / MinIO</div>
                  <div className="text-[11px] text-zinc-500">Object storage &amp; Synology C2</div>
                </button>
              </div>

              {storageBackend === "s3" && (
                <div className="space-y-3 rounded-xl border border-zinc-200 p-3.5 dark:border-zinc-800">
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <input
                      type="text"
                      value={s3Endpoint}
                      onChange={(e) => setS3Endpoint(e.target.value)}
                      placeholder="Endpoint URL (e.g. http://minio:9000)"
                      className="rounded-lg border border-zinc-300 bg-zinc-50 px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-950"
                    />
                    <input
                      type="text"
                      value={s3Bucket}
                      onChange={(e) => setS3Bucket(e.target.value)}
                      placeholder="Bucket name"
                      className="rounded-lg border border-zinc-300 bg-zinc-50 px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-950"
                    />
                    <input
                      type="text"
                      value={s3Region}
                      onChange={(e) => setS3Region(e.target.value)}
                      placeholder="Region (us-east-1)"
                      className="rounded-lg border border-zinc-300 bg-zinc-50 px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-950"
                    />
                    <input
                      type="text"
                      value={s3Prefix}
                      onChange={(e) => setS3Prefix(e.target.value)}
                      placeholder="Prefix (media)"
                      className="rounded-lg border border-zinc-300 bg-zinc-50 px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-950"
                    />
                    <input
                      type="text"
                      value={s3AccessKey}
                      onChange={(e) => setS3AccessKey(e.target.value)}
                      placeholder="Access Key"
                      className="rounded-lg border border-zinc-300 bg-zinc-50 px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-950"
                    />
                    <input
                      type="password"
                      value={s3SecretKey}
                      onChange={(e) => setS3SecretKey(e.target.value)}
                      placeholder="Secret Key"
                      className="rounded-lg border border-zinc-300 bg-zinc-50 px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-950"
                    />
                  </div>
                  <label className="flex items-center gap-2 text-xs text-zinc-500">
                    <input
                      type="checkbox"
                      checked={s3PathStyle}
                      onChange={(e) => setS3PathStyle(e.target.checked)}
                      className="accent-emerald-500"
                    />
                    <span>Force path-style addressing (MinIO / R2 / Garage)</span>
                  </label>
                </div>
              )}

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={testStorage}
                  disabled={testingStorage}
                  className="inline-flex items-center gap-2 rounded-xl border border-zinc-300 px-3.5 py-2 text-xs font-semibold hover:border-zinc-500 dark:border-zinc-700"
                >
                  {testingStorage && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>Test Storage Connection</span>
                </button>
                {storageTestResult && (
                  <span
                    className={`text-xs font-medium ${
                      storageTestResult.ok ? "text-emerald-500" : "text-red-500"
                    }`}
                  >
                    {storageTestResult.message}
                  </span>
                )}
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <div>
                <h2 className="text-base font-semibold">Default Download &amp; ABR Mode</h2>
                <p className="text-xs text-zinc-500">
                  Adaptive Bitrate (ABR) stores multiple quality rungs so playback adapts to bandwidth like YouTube.
                </p>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(["abr", "single", "audio"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setDefaultMode(m)}
                    className={`rounded-xl border px-3 py-2.5 text-center text-xs font-semibold uppercase ${
                      defaultMode === m
                        ? "border-emerald-500 bg-emerald-500/10 text-emerald-500"
                        : "border-zinc-200 text-zinc-500 dark:border-zinc-800"
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>

              <div>
                <div className="mb-1.5 font-mono text-[10px] uppercase text-zinc-500">
                  Default ABR Resolution Ladder
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {[2160, 1440, 1080, 720, 480, 360].map((h) => {
                    const active = abrLadder.includes(h);
                    return (
                      <button
                        key={h}
                        type="button"
                        onClick={() =>
                          setAbrLadder((prev) =>
                            prev.includes(h)
                              ? prev.length > 1
                                ? prev.filter((x) => x !== h)
                                : prev
                              : [...prev, h].sort((a, b) => b - a)
                          )
                        }
                        className={`rounded-lg border px-2.5 py-1 font-mono text-xs ${
                          active
                            ? "border-emerald-500 bg-emerald-500/15 text-emerald-500"
                            : "border-zinc-200 text-zinc-500 dark:border-zinc-800"
                        }`}
                      >
                        {h}p
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-mono text-[10px] uppercase text-zinc-500">
                    Max Concurrent Workers
                  </label>
                  <select
                    value={maxConcurrent}
                    onChange={(e) => setMaxConcurrent(Number(e.target.value))}
                    className="w-full rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-950"
                  >
                    {[1, 2, 3, 4, 6].map((n) => (
                      <option key={n} value={n}>
                        {n} worker{n > 1 ? "s" : ""}
                      </option>
                    ))}
                  </select>
                </div>
                <label className="flex cursor-pointer items-center gap-2 self-end rounded-xl border border-zinc-200 px-3 py-2 text-xs dark:border-zinc-800">
                  <input
                    type="checkbox"
                    checked={keepFlatMp4}
                    onChange={(e) => setKeepFlatMp4(e.target.checked)}
                    className="accent-emerald-500"
                  />
                  <span>Keep flat MP4 alongside ABR</span>
                </label>
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-4">
              <div>
                <h2 className="text-base font-semibold">pgvector Semantic Search &amp; Launch</h2>
                <p className="text-xs text-zinc-500">
                  Choose how media embeddings are generated inside PostgreSQL pgvector.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setEmbProvider("local")}
                  className={`rounded-xl border p-3.5 text-left ${
                    embProvider === "local"
                      ? "border-emerald-500 bg-emerald-500/10"
                      : "border-zinc-200 dark:border-zinc-800"
                  }`}
                >
                  <div className="text-xs font-semibold">Built-in Local 384-d</div>
                  <div className="mt-0.5 text-[11px] text-zinc-500">
                    Zero external API, 100% offline NAS-ready
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setEmbProvider("openai")}
                  className={`rounded-xl border p-3.5 text-left ${
                    embProvider === "openai"
                      ? "border-emerald-500 bg-emerald-500/10"
                      : "border-zinc-200 dark:border-zinc-800"
                  }`}
                >
                  <div className="text-xs font-semibold">OpenAI / Ollama API</div>
                  <div className="mt-0.5 text-[11px] text-zinc-500">
                    Neural embeddings via /v1/embeddings
                  </div>
                </button>
              </div>

              {embProvider === "openai" && (
                <div className="space-y-2.5 rounded-xl border border-zinc-200 p-3 dark:border-zinc-800">
                  <input
                    type="url"
                    value={embUrl}
                    onChange={(e) => setEmbUrl(e.target.value)}
                    placeholder="API Base URL (e.g. https://api.openai.com/v1 or http://ollama:11434/v1)"
                    className="w-full rounded-lg border border-zinc-300 bg-zinc-50 px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-950"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={embModel}
                      onChange={(e) => setEmbModel(e.target.value)}
                      placeholder="Model"
                      className="rounded-lg border border-zinc-300 bg-zinc-50 px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-950"
                    />
                    <input
                      type="password"
                      value={embKey}
                      onChange={(e) => setEmbKey(e.target.value)}
                      placeholder="API Key (optional for Ollama)"
                      className="rounded-lg border border-zinc-300 bg-zinc-50 px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-950"
                    />
                  </div>
                </div>
              )}

              <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3 font-mono text-[11px] text-zinc-600 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400">
                <div className="flex items-center gap-1.5 font-semibold text-zinc-900 dark:text-zinc-100">
                  <Sparkles className="h-3.5 w-3.5 text-emerald-500" /> Ready to initialize
                </div>
                <div className="mt-1">
                  Admin: @{username} · Storage: {storageBackend.toUpperCase()} · Mode: {defaultMode.toUpperCase()}
                </div>
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-500">
              {error}
            </div>
          )}

          {/* Footer Navigation */}
          <div className="flex items-center justify-between border-t border-zinc-200 pt-4 dark:border-zinc-800">
            <button
              type="button"
              onClick={() => setStep((s) => Math.max(1, s - 1))}
              disabled={step === 1}
              className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium text-zinc-600 disabled:opacity-30 dark:text-zinc-400"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Back
            </button>

            {step < 4 ? (
              <button
                type="button"
                onClick={() => {
                  if (step === 1 && (!username.trim() || password.length < 8 || password !== confirmPassword)) {
                    setError("Enter a valid username and matching 8+ character password");
                    return;
                  }
                  setError("");
                  setStep((s) => s + 1);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-zinc-950 px-4 py-2 text-xs font-semibold text-white dark:bg-zinc-100 dark:text-zinc-950"
              >
                Continue <ArrowRight className="h-3.5 w-3.5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={handleFinish}
                disabled={submitting}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-5 py-2 text-xs font-bold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-50"
              >
                {submitting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Check className="h-3.5 w-3.5" />
                )}
                Complete Setup
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
