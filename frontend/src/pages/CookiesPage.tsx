import {
  Check,
  Cookie,
  Copy,
  FileUp,
  Lock,
  Plus,
  Smartphone,
  Terminal,
  Trash2,
} from "lucide-react";
import { ChangeEvent, useEffect, useState } from "react";
import { CookieStatusBadge } from "../components/Icons";
import { QrCodeSvg } from "../components/QrCodeSvg";
import { apiFetch } from "../lib/api";
import { formatRelativeTime } from "../lib/formatters";
import type { ApiTokenItem, CookiePreviewResult, CookieProfileItem } from "../types/api";

interface CookiesPageProps {
  profiles: CookieProfileItem[];
  initialRawCookies?: string;
  initialSource?: string;
  onRefresh: () => void;
}

export function CookiesPage({
  profiles,
  initialRawCookies = "",
  initialSource = "paste",
  onRefresh,
}: CookiesPageProps) {
  const [label, setLabel] = useState("");
  const [fallbackDomain, setFallbackDomain] = useState("");
  const [rawContent, setRawContent] = useState(initialRawCookies);
  const [source, setSource] = useState(initialSource);
  const [preview, setPreview] = useState<CookiePreviewResult | null>(null);
  const [previewError, setPreviewError] = useState("");
  const [saving, setSaving] = useState(false);

  const [tokens, setTokens] = useState<ApiTokenItem[]>([]);
  const [newToken, setNewToken] = useState<string>("");
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [activeGuideTab, setActiveGuideTab] = useState<"android" | "tasker" | "bookmarklet">(
    "android"
  );

  useEffect(() => {
    if (initialRawCookies) {
      setRawContent(initialRawCookies);
      setSource(initialSource);
      void runPreview(initialRawCookies, fallbackDomain);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialRawCookies]);

  useEffect(() => {
    apiFetch<ApiTokenItem[]>("/api/auth/tokens")
      .then(setTokens)
      .catch(() => {});
  }, []);

  const runPreview = async (content: string, domain: string) => {
    if (!content.trim()) {
      setPreview(null);
      setPreviewError("");
      return;
    }
    try {
      const res = await apiFetch<CookiePreviewResult>("/api/cookies/preview", {
        method: "POST",
        body: JSON.stringify({
          raw_content: content,
          fallback_domain: domain.trim() || null,
        }),
      });
      setPreview(res);
      setPreviewError("");
    } catch (err) {
      setPreview(null);
      setPreviewError(err instanceof Error ? err.message : "Could not parse cookies");
    }
  };

  const handleFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setRawContent(text);
    setSource("file_upload");
    if (!label) setLabel(file.name.replace(/\.(txt|json)$/i, ""));
    await runPreview(text, fallbackDomain);
  };

  const handleSave = async () => {
    if (!rawContent.trim()) return;
    setSaving(true);
    setPreviewError("");
    try {
      await apiFetch("/api/cookies", {
        method: "POST",
        body: JSON.stringify({
          label: label.trim(),
          raw_content: rawContent,
          fallback_domain: fallbackDomain.trim() || null,
          source,
        }),
      });
      setLabel("");
      setFallbackDomain("");
      setRawContent("");
      setPreview(null);
      onRefresh();
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : "Failed to save cookies");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    await apiFetch(`/api/cookies/${id}`, { method: "DELETE" });
    onRefresh();
  };

  const createSyncToken = async () => {
    const res = await apiFetch<ApiTokenItem>("/api/auth/tokens", {
      method: "POST",
      body: JSON.stringify({
        name: "Android Cookie Sync",
        scopes: ["cookies:write", "downloads:write"],
      }),
    });
    if (res.token) setNewToken(res.token);
    setTokens((prev) => [res, ...prev]);
  };

  const pushEndpoint = `${window.location.origin}/api/cookies/push`;
  const curlSnippet = `curl -X POST "${pushEndpoint}" \\
  -H "Authorization: Bearer ${newToken || "<YOUR_API_TOKEN>"}" \\
  -H "Content-Type: application/json" \\
  -d @<(python3 -c 'import json,sys; print(json.dumps({"raw_content": sys.stdin.read(), "source": "api_push"}))' < cookies.txt)`;

  const bookmarkletCode = `javascript:(function(){const d=location.hostname;const c=document.cookie;if(!c){alert('No readable non-HttpOnly cookies on '+d+'. Use Firefox + Cookie-Editor to export HttpOnly auth cookies.');return;}fetch('${pushEndpoint}',{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({domain:d,label:d+' (bookmarklet)',raw_content:c,source:'bookmarklet'})}).then(r=>r.ok?alert('Synced '+d+' cookies to ytdlhost'):alert('Sign into ytdlhost first ('+r.status+')'));})();`;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-lg font-bold tracking-tight">Encrypted Cookie Vault</h1>
        <p className="text-xs text-zinc-500">
          AES-256-GCM encrypted at rest · Auto-matched per domain for restricted YouTube, Instagram, X &amp; TikTok downloads
        </p>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        {/* Import Card */}
        <div className="space-y-3.5 rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900/50">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Cookie className="h-4 w-4 text-emerald-500" />
              <span>Import Cookies</span>
            </div>
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-zinc-300 px-2.5 py-1 text-xs font-medium hover:border-zinc-500 dark:border-zinc-700">
              <FileUp className="h-3.5 w-3.5" />
              <span>Upload .txt / .json</span>
              <input
                type="file"
                accept=".txt,.json,text/plain,application/json"
                onChange={handleFileUpload}
                className="hidden"
              />
            </label>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2">
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Profile label (e.g. YouTube Android)"
              className="rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-950"
            />
            <input
              type="text"
              value={fallbackDomain}
              onChange={(e) => setFallbackDomain(e.target.value)}
              placeholder="Domain (needed only for header string)"
              className="rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-950"
            />
          </div>

          <textarea
            rows={6}
            value={rawContent}
            onChange={(e) => {
              setRawContent(e.target.value);
              void runPreview(e.target.value, fallbackDomain);
            }}
            placeholder="Paste Netscape cookies.txt or Cookie-Editor JSON export here (or share cookies.txt directly from Android to ytdlhost PWA)..."
            className="w-full rounded-xl border border-zinc-300 bg-zinc-50 p-3 font-mono text-[11px] outline-none focus:border-emerald-500 dark:border-zinc-800 dark:bg-zinc-950"
          />

          {preview && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                  Detected {preview.cookie_count} cookies · {preview.primary_domain}
                </span>
                <CookieStatusBadge health={preview.has_auth_cookies ? "valid" : preview.health} />
              </div>
              <div className="mt-1 font-mono text-[10px] text-zinc-600 dark:text-zinc-300">
                Domains: {preview.domains.join(", ")} · Auth/HttpOnly:{" "}
                {preview.has_auth_cookies ? "Yes" : "Standard"}
              </div>
            </div>
          )}

          {previewError && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-500">
              {previewError}
            </div>
          )}

          <button
            type="button"
            onClick={handleSave}
            disabled={saving || !rawContent.trim() || Boolean(previewError)}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-zinc-950 py-2.5 text-xs font-semibold text-white transition hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white"
          >
            <Lock className="h-3.5 w-3.5" />
            <span>{saving ? "Encrypting..." : "Encrypt & Save to Vault"}</span>
          </button>
        </div>

        {/* Android Cookie Sync Workflow Guide */}
        <div className="space-y-3.5 rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900/50">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Smartphone className="h-4 w-4 text-emerald-500" />
              <span>Android Cookie Sync</span>
            </div>
            <div className="flex gap-1">
              {(["android", "tasker", "bookmarklet"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setActiveGuideTab(t)}
                  className={`rounded-lg px-2 py-1 font-mono text-[10px] uppercase ${
                    activeGuideTab === t
                      ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950"
                      : "text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>

          {activeGuideTab === "android" && (
            <div className="space-y-2.5 text-xs text-zinc-600 dark:text-zinc-400">
              <p>
                Android browsers isolate site cookies (including <code className="font-mono">HttpOnly</code> login tokens like YouTube <code className="font-mono">SAPISID</code> or X <code className="font-mono">auth_token</code>) from other apps. To import full session cookies from your phone:
              </p>
              <ol className="list-inside list-decimal space-y-1.5">
                <li>
                  Install <strong>Firefox for Android</strong> (or Edge/Kiwi) and add{" "}
                  <strong>Cookie-Editor</strong> or <strong>Get cookies.txt LOCALLY</strong>.
                </li>
                <li>
                  Sign into YouTube / Instagram / X in that mobile browser tab and tap{" "}
                  <strong>Export → Netscape / JSON</strong>.
                </li>
                <li>
                  Either <strong>Share the exported .txt/.json file directly to ytdlhost</strong> from Android Share Sheet, or paste/upload it on the left.
                </li>
              </ol>
            </div>
          )}

          {activeGuideTab === "tasker" && (
            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-zinc-500">
                  Push automatically from Termux, Tasker, or desktop script ({tokens.length} tokens)
                </span>
                <button
                  type="button"
                  onClick={createSyncToken}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-300 px-2.5 py-1 text-xs font-medium dark:border-zinc-700"
                >
                  <Plus className="h-3 w-3" /> Generate Token
                </button>
              </div>
              {newToken && (
                <div className="flex flex-col items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3">
                  <div className="font-mono text-[11px] text-emerald-500 break-all">
                    {newToken}
                  </div>
                  <QrCodeSvg value={newToken} size={112} />
                </div>
              )}
              <div className="relative rounded-xl border border-zinc-200 bg-zinc-50 p-3 dark:border-zinc-800 dark:bg-zinc-950">
                <pre className="overflow-x-auto font-mono text-[10px] text-zinc-700 dark:text-zinc-300">
                  {curlSnippet}
                </pre>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(curlSnippet);
                    setCopiedCmd(true);
                    setTimeout(() => setCopiedCmd(false), 1600);
                  }}
                  className="absolute right-2 top-2 rounded-lg border border-zinc-300 bg-white p-1 dark:border-zinc-700 dark:bg-zinc-900"
                >
                  {copiedCmd ? (
                    <Check className="h-3 w-3 text-emerald-500" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                </button>
              </div>
            </div>
          )}

          {activeGuideTab === "bookmarklet" && (
            <div className="space-y-2.5 text-xs text-zinc-600 dark:text-zinc-400">
              <p>
                Bookmark this snippet in your mobile browser to send standard JS-readable cookies from any open tab directly to your signed-in ytdlhost server:
              </p>
              <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-2.5 font-mono text-[10px] break-all dark:border-zinc-800 dark:bg-zinc-950">
                {bookmarkletCode}
              </div>
              <button
                type="button"
                onClick={() => navigator.clipboard.writeText(bookmarkletCode)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-medium text-zinc-900 dark:border-zinc-700 dark:text-zinc-100"
              >
                <Terminal className="h-3.5 w-3.5" /> Copy Bookmarklet
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Saved Profiles */}
      <div className="space-y-2.5">
        <h2 className="font-mono text-xs uppercase tracking-wider text-zinc-500">
          Saved Profiles ({profiles.length})
        </h2>
        {profiles.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-zinc-300 p-8 text-center text-xs text-zinc-500 dark:border-zinc-800">
            No cookies stored yet. Public videos work without cookies; import cookies for age-restricted or member-only feeds.
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {profiles.map((p) => (
              <div
                key={p.id}
                className="flex flex-col justify-between rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900/50"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold">{p.label}</div>
                      <div className="font-mono text-[11px] text-emerald-600 dark:text-emerald-400">
                        {p.primary_domain}
                      </div>
                    </div>
                    <CookieStatusBadge health={p.health} />
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {p.cookie_names_preview.slice(0, 4).map((name) => (
                      <span
                        key={name}
                        className="rounded border border-zinc-200 px-1.5 py-0.5 font-mono text-[10px] text-zinc-500 dark:border-zinc-800"
                      >
                        {name}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="mt-3 flex items-center justify-between border-t border-zinc-100 pt-2.5 font-mono text-[10px] text-zinc-500 dark:border-zinc-800">
                  <span>
                    {p.cookie_count} keys · {p.last_used_at ? `used ${formatRelativeTime(p.last_used_at)}` : p.source}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleDelete(p.id)}
                    className="rounded p-1 text-zinc-400 hover:text-red-500"
                    title="Delete profile"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
