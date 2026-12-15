import {
  Check,
  Cloud,
  Cpu,
  HardDrive,
  Key,
  Loader2,
  Plus,
  Server,
  Shield,
  Smartphone,
  Trash2,
  Users,
} from "lucide-react";
import { FormEvent, useEffect, useState } from "react";
import { ProtocolBadge } from "../components/Icons";
import { QrCodeSvg } from "../components/QrCodeSvg";
import { ThemeToggle } from "../components/ThemeToggle";
import { apiFetch } from "../lib/api";
import { formatBytes, formatRelativeTime } from "../lib/formatters";
import type { ApiTokenItem, SystemInfo, UserProfile, UserSessionItem } from "../types/api";

interface SettingsPageProps {
  user: UserProfile;
}

export function SettingsPage({ user }: SettingsPageProps) {
  const [info, setInfo] = useState<SystemInfo | null>(null);
  const [sessions, setSessions] = useState<UserSessionItem[]>([]);
  const [tokens, setTokens] = useState<ApiTokenItem[]>([]);
  const [users, setUsers] = useState<Array<UserProfile & { is_active: boolean; created_at: string }>>([]);

  // Editable Admin Settings
  const [siteName, setSiteName] = useState("ytdlhost");
  const [storageBackend, setStorageBackend] = useState<"local" | "s3">("local");
  const [s3Endpoint, setS3Endpoint] = useState("");
  const [s3Bucket, setS3Bucket] = useState("ytdlhost");
  const [s3Region, setS3Region] = useState("us-east-1");
  const [s3Prefix, setS3Prefix] = useState("media");
  const [s3AccessKey, setS3AccessKey] = useState("");
  const [s3SecretKey, setS3SecretKey] = useState("");
  const [s3PathStyle, setS3PathStyle] = useState(true);

  const [defaultMode, setDefaultMode] = useState<"abr" | "single" | "audio">("abr");
  const [abrLadder, setAbrLadder] = useState<number[]>([1080, 720, 480, 360]);
  const [proxyUrl, setProxyUrl] = useState("");
  const [sponsorblock, setSponsorblock] = useState(false);

  const [embProvider, setEmbProvider] = useState<"local" | "openai">("local");
  const [embUrl, setEmbUrl] = useState("");
  const [embKey, setEmbKey] = useState("");
  const [embModel, setEmbModel] = useState("text-embedding-3-small");

  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState("");
  const [testMsg, setTestMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [tokenName, setTokenName] = useState("");
  const [createdToken, setCreatedToken] = useState("");

  const [newUsername, setNewUsername] = useState("");
  const [newDisplay, setNewDisplay] = useState("");
  const [newPassword, setNewPassword] = useState("");

  const loadAll = async () => {
    apiFetch<UserSessionItem[]>("/api/auth/sessions").then(setSessions).catch(() => {});
    apiFetch<ApiTokenItem[]>("/api/auth/tokens").then(setTokens).catch(() => {});
    if (user.is_admin) {
      apiFetch<SystemInfo>("/api/system/info")
        .then((d) => {
          setInfo(d);
          setSiteName(d.site_name);
          setStorageBackend(d.storage.backend);
          setS3Endpoint(d.storage.s3_endpoint_url);
          setS3Bucket(d.storage.s3_bucket);
          setS3Region(d.storage.s3_region);
          setS3Prefix(d.storage.s3_prefix);
          setS3PathStyle(d.storage.s3_force_path_style);
          setDefaultMode(d.downloads.default_mode);
          setAbrLadder(d.downloads.abr_ladder);
          setProxyUrl(d.downloads.proxy_url);
          setSponsorblock(d.downloads.sponsorblock);
          setEmbProvider(d.embeddings.provider);
          setEmbUrl(d.embeddings.api_url);
          setEmbModel(d.embeddings.model);
        })
        .catch(() => {});
      apiFetch<Array<UserProfile & { is_active: boolean; created_at: string }>>(
        "/api/auth/users"
      )
        .then(setUsers)
        .catch(() => {});
    }
  };

  useEffect(() => {
    void loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user.is_admin]);

  const handleSaveSettings = async () => {
    setSaving(true);
    setSaveMsg("");
    try {
      await apiFetch("/api/system/settings", {
        method: "PUT",
        body: JSON.stringify({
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
            ...(info?.downloads || {}),
            default_mode: defaultMode,
            abr_ladder: abrLadder,
            proxy_url: proxyUrl,
            sponsorblock,
          },
          embeddings: {
            provider: embProvider,
            api_url: embUrl,
            api_key: embKey,
            model: embModel,
          },
        }),
      });
      setSaveMsg("Settings saved");
      void loadAll();
    } catch (err) {
      setSaveMsg(err instanceof Error ? err.message : "Failed saving");
    } finally {
      setSaving(false);
    }
  };

  const handleTestStorage = async () => {
    setTestMsg(null);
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
      setTestMsg({
        ok: true,
        text: res.details?.free_bytes
          ? `OK · ${formatBytes(res.details.free_bytes)} free`
          : `OK · S3 bucket "${res.details?.bucket}" accessible`,
      });
    } else {
      setTestMsg({ ok: false, text: res.error || "Storage check failed" });
    }
  };

  const handleCreateToken = async (e: FormEvent) => {
    e.preventDefault();
    if (!tokenName.trim()) return;
    const res = await apiFetch<ApiTokenItem>("/api/auth/tokens", {
      method: "POST",
      body: JSON.stringify({
        name: tokenName,
        scopes: ["cookies:write", "downloads:write", "media:read"],
      }),
    });
    if (res.token) setCreatedToken(res.token);
    setTokenName("");
    setTokens((prev) => [res, ...prev]);
  };

  const handleCreateUser = async (e: FormEvent) => {
    e.preventDefault();
    if (!newUsername.trim() || newPassword.length < 8) return;
    await apiFetch("/api/auth/users", {
      method: "POST",
      body: JSON.stringify({
        username: newUsername,
        display_name: newDisplay || newUsername,
        password: newPassword,
        is_admin: false,
      }),
    });
    setNewUsername("");
    setNewDisplay("");
    setNewPassword("");
    void loadAll();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold tracking-tight">System &amp; Deployment</h1>
          <p className="text-xs text-zinc-500">
            HTTP/3 transport, Synology NAS / Coolify runtime, storage &amp; device sessions
          </p>
        </div>
        <ThemeToggle />
      </div>

      {/* Runtime Telemetry Cards (Admin) */}
      {info && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900/50">
            <div className="flex items-center justify-between text-xs text-zinc-500">
              <span>Transport</span>
              <Server className="h-3.5 w-3.5" />
            </div>
            <div className="mt-2">
              <ProtocolBadge protocol={info.protocol} />
            </div>
            <div className="mt-1 font-mono text-[10px] text-zinc-500">
              Caddy QUIC 443/udp + Coolify ready
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900/50">
            <div className="flex items-center justify-between text-xs text-zinc-500">
              <span>Extractors</span>
              <Cpu className="h-3.5 w-3.5" />
            </div>
            <div className="mt-2 font-mono text-sm font-semibold">
              yt-dlp {info.versions.yt_dlp}
            </div>
            <div className="mt-0.5 font-mono text-[10px] text-zinc-500">
              Deno {info.versions.deno} · FFmpeg {info.versions.ffmpeg}
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900/50">
            <div className="flex items-center justify-between text-xs text-zinc-500">
              <span>Storage</span>
              {info.storage.backend === "s3" ? (
                <Cloud className="h-3.5 w-3.5" />
              ) : (
                <HardDrive className="h-3.5 w-3.5" />
              )}
            </div>
            <div className="mt-2 font-mono text-sm font-semibold uppercase">
              {info.storage.backend}
            </div>
            <div className="mt-0.5 font-mono text-[10px] text-zinc-500">
              {info.storage.health.free_bytes
                ? `${formatBytes(info.storage.health.free_bytes)} free`
                : info.storage.s3_bucket}
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900/50">
            <div className="flex items-center justify-between text-xs text-zinc-500">
              <span>NAS UID/GID</span>
              <Shield className="h-3.5 w-3.5" />
            </div>
            <div className="mt-2 font-mono text-sm font-semibold">
              {info.runtime.puid}:{info.runtime.pgid}
            </div>
            <div className="mt-0.5 truncate font-mono text-[10px] text-zinc-500">
              {info.runtime.media_root}
            </div>
          </div>
        </div>
      )}

      {/* Admin Storage & ABR Config */}
      {user.is_admin && info && (
        <div className="space-y-4 rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900/50">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Server Configuration</h2>
            {saveMsg && (
              <span className="inline-flex items-center gap-1 font-mono text-xs text-emerald-500">
                <Check className="h-3.5 w-3.5" /> {saveMsg}
              </span>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block font-mono text-[10px] uppercase text-zinc-500">
                Instance Name
              </label>
              <input
                type="text"
                value={siteName}
                onChange={(e) => setSiteName(e.target.value)}
                className="w-full rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-950"
              />
            </div>
            <div>
              <label className="mb-1 block font-mono text-[10px] uppercase text-zinc-500">
                yt-dlp Proxy (Optional HTTP / SOCKS5)
              </label>
              <input
                type="text"
                value={proxyUrl}
                onChange={(e) => setProxyUrl(e.target.value)}
                placeholder="socks5://127.0.0.1:1080"
                className="w-full rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-950"
              />
            </div>
          </div>

          {/* Storage Selector */}
          <div className="space-y-3 border-t border-zinc-200 pt-4 dark:border-zinc-800">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[11px] uppercase text-zinc-500">
                Storage Backend
              </span>
              <div className="flex gap-1.5">
                {(["local", "s3"] as const).map((b) => (
                  <button
                    key={b}
                    type="button"
                    onClick={() => setStorageBackend(b)}
                    className={`rounded-lg border px-2.5 py-1 font-mono text-[11px] uppercase ${
                      storageBackend === b
                        ? "border-emerald-500 bg-emerald-500/15 text-emerald-500"
                        : "border-zinc-300 text-zinc-500 dark:border-zinc-700"
                    }`}
                  >
                    {b}
                  </button>
                ))}
              </div>
            </div>

            {storageBackend === "s3" && (
              <div className="grid gap-2.5 sm:grid-cols-3">
                <input
                  type="text"
                  value={s3Endpoint}
                  onChange={(e) => setS3Endpoint(e.target.value)}
                  placeholder="Endpoint URL"
                  className="rounded-lg border border-zinc-300 bg-zinc-50 px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-950"
                />
                <input
                  type="text"
                  value={s3Bucket}
                  onChange={(e) => setS3Bucket(e.target.value)}
                  placeholder="Bucket"
                  className="rounded-lg border border-zinc-300 bg-zinc-50 px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-950"
                />
                <input
                  type="text"
                  value={s3Region}
                  onChange={(e) => setS3Region(e.target.value)}
                  placeholder="Region"
                  className="rounded-lg border border-zinc-300 bg-zinc-50 px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-950"
                />
                <input
                  type="text"
                  value={s3Prefix}
                  onChange={(e) => setS3Prefix(e.target.value)}
                  placeholder="Prefix"
                  className="rounded-lg border border-zinc-300 bg-zinc-50 px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-950"
                />
                <input
                  type="text"
                  value={s3AccessKey}
                  onChange={(e) => setS3AccessKey(e.target.value)}
                  placeholder={info.storage.has_s3_credentials ? "Access Key (saved)" : "Access Key"}
                  className="rounded-lg border border-zinc-300 bg-zinc-50 px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-950"
                />
                <input
                  type="password"
                  value={s3SecretKey}
                  onChange={(e) => setS3SecretKey(e.target.value)}
                  placeholder={info.storage.has_s3_credentials ? "Secret Key (saved)" : "Secret Key"}
                  className="rounded-lg border border-zinc-300 bg-zinc-50 px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-950"
                />
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleTestStorage}
                className="rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-medium dark:border-zinc-700"
              >
                Test Storage
              </button>
              {testMsg && (
                <span className={`text-xs ${testMsg.ok ? "text-emerald-500" : "text-red-500"}`}>
                  {testMsg.text}
                </span>
              )}
            </div>
          </div>

          {/* pgvector Embeddings Config */}
          <div className="space-y-3 border-t border-zinc-200 pt-4 dark:border-zinc-800">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[11px] uppercase text-zinc-500">
                pgvector Semantic Embeddings
              </span>
              <div className="flex gap-1.5">
                {(["local", "openai"] as const).map((ep) => (
                  <button
                    key={ep}
                    type="button"
                    onClick={() => setEmbProvider(ep)}
                    className={`rounded-lg border px-2.5 py-1 font-mono text-[11px] uppercase ${
                      embProvider === ep
                        ? "border-emerald-500 bg-emerald-500/15 text-emerald-500"
                        : "border-zinc-300 text-zinc-500 dark:border-zinc-700"
                    }`}
                  >
                    {ep}
                  </button>
                ))}
              </div>
            </div>
            {embProvider === "openai" && (
              <div className="grid gap-2.5 sm:grid-cols-3">
                <input
                  type="url"
                  value={embUrl}
                  onChange={(e) => setEmbUrl(e.target.value)}
                  placeholder="API Base URL"
                  className="rounded-lg border border-zinc-300 bg-zinc-50 px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-950"
                />
                <input
                  type="text"
                  value={embModel}
                  onChange={(e) => setEmbModel(e.target.value)}
                  placeholder="Embedding Model"
                  className="rounded-lg border border-zinc-300 bg-zinc-50 px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-950"
                />
                <input
                  type="password"
                  value={embKey}
                  onChange={(e) => setEmbKey(e.target.value)}
                  placeholder={info.embeddings.has_api_key ? "API Key (saved)" : "API Key"}
                  className="rounded-lg border border-zinc-300 bg-zinc-50 px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-950"
                />
              </div>
            )}
          </div>

          <div className="flex justify-end border-t border-zinc-200 pt-4 dark:border-zinc-800">
            <button
              type="button"
              onClick={handleSaveSettings}
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-xl bg-zinc-950 px-4 py-2 text-xs font-semibold text-white dark:bg-zinc-100 dark:text-zinc-950"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Save Changes
            </button>
          </div>
        </div>
      )}

      {/* Active Sessions & API Tokens */}
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="space-y-3 rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900/50">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Smartphone className="h-4 w-4 text-emerald-500" />
            <span>Active Device Sessions ({sessions.length})</span>
          </div>
          <div className="space-y-2">
            {sessions.map((s) => (
              <div
                key={s.id}
                className="flex items-center justify-between rounded-xl border border-zinc-200 px-3 py-2 text-xs dark:border-zinc-800"
              >
                <div>
                  <div className="font-medium">
                    {s.device_label}{" "}
                    {s.is_current && (
                      <span className="ml-1 rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] text-emerald-500">
                        THIS DEVICE
                      </span>
                    )}
                  </div>
                  <div className="font-mono text-[10px] text-zinc-500">
                    {s.ip_address || "LAN"} · seen {formatRelativeTime(s.last_seen_at)}
                  </div>
                </div>
                {!s.is_current && (
                  <button
                    type="button"
                    onClick={async () => {
                      await apiFetch(`/api/auth/sessions/${s.id}`, { method: "DELETE" });
                      void loadAll();
                    }}
                    className="rounded p-1 text-zinc-400 hover:text-red-500"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>

        <div className="space-y-3 rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900/50">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Key className="h-4 w-4 text-emerald-500" />
            <span>API Tokens (Android Tasker / Termux)</span>
          </div>
          <form onSubmit={handleCreateToken} className="flex gap-2">
            <input
              type="text"
              value={tokenName}
              onChange={(e) => setTokenName(e.target.value)}
              placeholder="Token label (e.g. Pixel Tasker)"
              className="flex-1 rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-950"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1 rounded-xl bg-zinc-950 px-3 py-2 text-xs font-semibold text-white dark:bg-zinc-100 dark:text-zinc-950"
            >
              <Plus className="h-3.5 w-3.5" /> Create
            </button>
          </form>

          {createdToken && (
            <div className="flex flex-col items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3">
              <div className="font-mono text-[11px] text-emerald-500 break-all">
                {createdToken}
              </div>
              <QrCodeSvg value={createdToken} size={112} />
            </div>
          )}

          <div className="space-y-1.5">
            {tokens.map((t) => (
              <div
                key={t.id}
                className="flex items-center justify-between rounded-xl border border-zinc-200 px-3 py-2 text-xs dark:border-zinc-800"
              >
                <div>
                  <div className="font-medium">{t.name}</div>
                  <div className="font-mono text-[10px] text-zinc-500">
                    {t.token_prefix}… · {t.last_used_at ? `used ${formatRelativeTime(t.last_used_at)}` : "unused"}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await apiFetch(`/api/auth/tokens/${t.id}`, { method: "DELETE" });
                    void loadAll();
                  }}
                  className="rounded p-1 text-zinc-400 hover:text-red-500"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Private Users (Admin) */}
      {user.is_admin && (
        <div className="space-y-3 rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900/50">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Users className="h-4 w-4 text-emerald-500" />
            <span>Private Accounts ({users.length})</span>
          </div>
          <form onSubmit={handleCreateUser} className="grid gap-2 sm:grid-cols-4">
            <input
              type="text"
              value={newUsername}
              onChange={(e) => setNewUsername(e.target.value)}
              placeholder="Username"
              className="rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-950"
            />
            <input
              type="text"
              value={newDisplay}
              onChange={(e) => setNewDisplay(e.target.value)}
              placeholder="Display name"
              className="rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-950"
            />
            <input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Password (8+ chars)"
              className="rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-950"
            />
            <button
              type="submit"
              className="rounded-xl bg-zinc-950 px-3 py-2 text-xs font-semibold text-white dark:bg-zinc-100 dark:text-zinc-950"
            >
              Add Member
            </button>
          </form>
          <div className="flex flex-wrap gap-2">
            {users.map((u) => (
              <div
                key={u.id}
                className="flex items-center gap-2 rounded-xl border border-zinc-200 px-3 py-1.5 text-xs dark:border-zinc-800"
              >
                <span className="font-medium">@{u.username}</span>
                {u.is_admin && (
                  <span className="font-mono text-[10px] text-emerald-500">ADMIN</span>
                )}
                {u.id !== user.id && (
                  <button
                    type="button"
                    onClick={async () => {
                      await apiFetch(`/api/auth/users/${u.id}`, { method: "DELETE" });
                      void loadAll();
                    }}
                    className="text-zinc-400 hover:text-red-500"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
