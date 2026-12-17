import {
  Activity,
  Cookie,
  Film,
  ListVideo,
  LogOut,
  Plus,
  Settings,
  Users,
  WifiOff,
} from "lucide-react";
import type { ReactNode } from "react";
import type { SystemStatus, UserProfile } from "../types/api";
import { ProtocolBadge } from "./Icons";
import { ThemeToggle } from "./ThemeToggle";

export type NavTab =
  | "library"
  | "others"
  | "queue"
  | "cookies"
  | "playlists"
  | "offline"
  | "settings";

interface AppShellProps {
  activeTab: NavTab;
  onTabChange: (tab: NavTab) => void;
  user: UserProfile;
  status: SystemStatus | null;
  activeJobCount: number;
  offlineCount: number;
  otherUsersMediaCount: number;
  onOpenCapture: () => void;
  onLogout: () => void;
  children: ReactNode;
}

export function AppShell({
  activeTab,
  onTabChange,
  user,
  status,
  activeJobCount,
  offlineCount,
  otherUsersMediaCount,
  onOpenCapture,
  onLogout,
  children,
}: AppShellProps) {
  const navItems: Array<{
    id: NavTab;
    label: string;
    icon: typeof Film;
    badge?: number;
  }> = [
    { id: "library", label: "Library", icon: Film },
    ...(user.is_admin
      ? [
          {
            id: "others" as NavTab,
            label: "Users",
            icon: Users,
            badge: otherUsersMediaCount || undefined,
          },
        ]
      : []),
    { id: "queue", label: "Queue", icon: Activity, badge: activeJobCount || undefined },
    { id: "cookies", label: "Cookies", icon: Cookie },
    { id: "playlists", label: "Lists", icon: ListVideo },
    { id: "offline", label: "Device", icon: WifiOff, badge: offlineCount || undefined },
    { id: "settings", label: "System", icon: Settings },
  ];

  return (
    <div className="flex min-h-screen flex-col bg-zinc-50 text-zinc-950 md:flex-row dark:bg-zinc-950 dark:text-zinc-50">
      {/* Desktop Sidebar */}
      <aside className="hidden w-60 shrink-0 flex-col justify-between border-r border-zinc-200 bg-white p-4 md:flex dark:border-zinc-800/80 dark:bg-zinc-950">
        <div className="space-y-6">
          <div className="flex items-center justify-between px-1">
            <div className="flex items-center gap-2.5">
              <img src="/icons/icon.svg" alt="ytdlhost" className="h-7 w-7 rounded-lg" />
              <div>
                <div className="text-sm font-bold tracking-tight">
                  {status?.site_name || "ytdlhost"}
                </div>
                <div className="font-mono text-[10px] text-zinc-500">
                  yt-dlp {status?.ytdlp_version || ""}
                </div>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenCapture}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-zinc-950 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white"
          >
            <Plus className="h-4 w-4" />
            <span>Capture URL</span>
          </button>

          <nav className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onTabChange(item.id)}
                  className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs font-medium transition ${
                    active
                      ? "bg-zinc-900 text-white dark:bg-zinc-800/90 dark:text-zinc-50"
                      : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-100"
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="h-4 w-4" />
                    <span>{item.label}</span>
                  </span>
                  {item.badge !== undefined && (
                    <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-500">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="space-y-3 border-t border-zinc-200 pt-4 dark:border-zinc-800/80">
          <div className="flex items-center justify-between px-1">
            <ProtocolBadge protocol={status?.protocol || "HTTPS"} />
            <ThemeToggle compact />
          </div>
          <div className="flex items-center justify-between rounded-xl border border-zinc-200 px-3 py-2 dark:border-zinc-800">
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold">{user.display_name}</div>
              <div className="truncate font-mono text-[10px] text-zinc-500">
                @{user.username}
              </div>
            </div>
            <button
              type="button"
              onClick={onLogout}
              title="Sign out"
              className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-100 hover:text-red-500 dark:hover:bg-zinc-900"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Top Header */}
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-zinc-200 bg-white/90 px-4 py-2.5 backdrop-blur md:hidden dark:border-zinc-800 dark:bg-zinc-950/90">
        <div className="flex items-center gap-2">
          <img src="/icons/icon.svg" alt="ytdlhost" className="h-6 w-6 rounded-md" />
          <span className="text-sm font-bold tracking-tight">
            {status?.site_name || "ytdlhost"}
          </span>
          <ProtocolBadge protocol={status?.protocol || "HTTPS"} />
        </div>
        <div className="flex items-center gap-2">
          <ThemeToggle compact />
          <button
            type="button"
            onClick={onOpenCapture}
            className="inline-flex items-center gap-1 rounded-lg bg-zinc-950 px-2.5 py-1.5 text-xs font-semibold text-white dark:bg-zinc-100 dark:text-zinc-950"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 pb-24 md:pb-8">
        <div className="mx-auto max-w-6xl px-4 py-5 sm:px-6">{children}</div>
      </main>

      {/* Android PWA Bottom Navigation */}
      <nav
        className={`pb-safe fixed bottom-0 left-0 right-0 z-30 grid ${
          navItems.length === 7 ? "grid-cols-7" : "grid-cols-6"
        } border-t border-zinc-200 bg-white/95 pt-1.5 backdrop-blur md:hidden dark:border-zinc-800 dark:bg-zinc-950/95`}
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onTabChange(item.id)}
              className={`relative flex flex-col items-center gap-0.5 py-1 text-[10px] font-medium ${
                active
                  ? "text-zinc-950 dark:text-white"
                  : "text-zinc-500 dark:text-zinc-500"
              }`}
            >
              <Icon className={`h-4 w-4 ${active ? "text-emerald-500" : ""}`} />
              <span>{item.label}</span>
              {item.badge !== undefined && (
                <span className="absolute right-2 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-emerald-500 px-1 font-mono text-[9px] font-bold text-zinc-950">
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>
    </div>
  );
}
