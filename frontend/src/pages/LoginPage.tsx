import { Loader2, Lock } from "lucide-react";
import { FormEvent, useState } from "react";
import { ProtocolBadge } from "../components/Icons";
import { ThemeToggle } from "../components/ThemeToggle";
import { apiFetch } from "../lib/api";
import type { SystemStatus, UserProfile } from "../types/api";

interface LoginPageProps {
  status: SystemStatus | null;
  onLogin: (user: UserProfile) => void;
}

export function LoginPage({ status, onLogin }: LoginPageProps) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      const res = await apiFetch<{ user: UserProfile }>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ username, password }),
      });
      onLogin(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid credentials");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-zinc-50 px-4 text-zinc-950 dark:bg-zinc-950 dark:text-zinc-50">
      <div className="w-full max-w-sm space-y-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <img src="/icons/icon.svg" alt="ytdlhost" className="h-8 w-8 rounded-lg" />
            <div>
              <h1 className="text-base font-bold tracking-tight">
                {status?.site_name || "ytdlhost"}
              </h1>
              <p className="font-mono text-[10px] text-zinc-500">Private Media Vault</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <ProtocolBadge protocol={status?.protocol || "HTTPS"} />
            <ThemeToggle compact />
          </div>
        </div>

        <form
          onSubmit={handleSubmit}
          className="space-y-4 rounded-2xl border border-zinc-200 bg-white p-6 shadow-xl dark:border-zinc-800 dark:bg-zinc-900/60"
        >
          <div className="flex items-center gap-2 text-xs font-medium text-zinc-500">
            <Lock className="h-3.5 w-3.5" />
            <span>Sign in to access your server</span>
          </div>

          <div>
            <label className="mb-1 block font-mono text-[10px] uppercase text-zinc-500">
              Username
            </label>
            <input
              type="text"
              required
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="w-full rounded-xl border border-zinc-300 bg-zinc-50 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-500 dark:border-zinc-800 dark:bg-zinc-950"
            />
          </div>

          <div>
            <label className="mb-1 block font-mono text-[10px] uppercase text-zinc-500">
              Password
            </label>
            <input
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-xl border border-zinc-300 bg-zinc-50 px-3.5 py-2.5 text-sm outline-none focus:border-emerald-500 dark:border-zinc-800 dark:bg-zinc-950"
            />
          </div>

          {error && (
            <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-500">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-zinc-950 py-2.5 text-xs font-semibold text-white transition hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white"
          >
            {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            <span>Sign In</span>
          </button>
        </form>
      </div>
    </div>
  );
}
