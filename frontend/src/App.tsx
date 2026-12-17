import { Loader2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { AppShell, NavTab } from "./components/AppShell";
import { CaptureSheet } from "./components/CaptureSheet";
import { ShareModal } from "./components/ShareModal";
import { apiFetch } from "./lib/api";
import { listOfflineItems, OfflineCachedEntry } from "./lib/offlineStore";
import {
  consumeStagedShare,
  extractFirstUrl,
  looksLikeCookiePayload,
} from "./lib/shareBridge";
import { CookiesPage } from "./pages/CookiesPage";
import { LibraryPage } from "./pages/LibraryPage";
import { LoginPage } from "./pages/LoginPage";
import { OfflinePage } from "./pages/OfflinePage";
import { PlaylistsPage } from "./pages/PlaylistsPage";
import { PublicSharePage } from "./pages/PublicSharePage";
import { QueuePage } from "./pages/QueuePage";
import { SettingsPage } from "./pages/SettingsPage";
import { SetupWizard } from "./pages/SetupWizard";
import type {
  CookieProfileItem,
  DownloadJobItem,
  MediaItem,
  MediaOwnerFacet,
  PlaylistSummary,
  SystemStatus,
  UserProfile,
} from "./types/api";

export function App() {
  // Handle public share pages (/s/<slug>) directly without requiring login
  const pathname = window.location.pathname;
  if (pathname.startsWith("/s/") && pathname.length > 3) {
    const slug = decodeURIComponent(pathname.slice(3).split("/")[0]);
    return <PublicSharePage slug={slug} />;
  }

  return <AuthenticatedApp />;
}

function AuthenticatedApp() {
  const [booting, setBooting] = useState(true);
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [activeTab, setActiveTab] = useState<NavTab>("library");

  const [media, setMedia] = useState<MediaItem[]>([]);
  const [providers, setProviders] = useState<Array<{ badge: string; count: number }>>([]);
  const [otherMedia, setOtherMedia] = useState<MediaItem[]>([]);
  const [otherProviders, setOtherProviders] = useState<Array<{ badge: string; count: number }>>([]);
  const [otherOwners, setOtherOwners] = useState<MediaOwnerFacet[]>([]);
  const [otherUsersMediaCount, setOtherUsersMediaCount] = useState(0);

  const [jobs, setJobs] = useState<DownloadJobItem[]>([]);
  const [cookies, setCookies] = useState<CookieProfileItem[]>([]);
  const [playlists, setPlaylists] = useState<PlaylistSummary[]>([]);
  const [offlineEntries, setOfflineEntries] = useState<OfflineCachedEntry[]>([]);

  const [selectedMediaId, setSelectedMediaId] = useState<string | null>(null);
  const [shareTargetMedia, setShareTargetMedia] = useState<MediaItem | null>(null);
  const [activePlaylistFilter, setActivePlaylistFilter] = useState("");
  const [mediaFilters, setMediaFilters] = useState({
    q: "",
    provider: "",
    mediaType: "",
    favorite: false,
    playlistId: "",
    ownerId: "",
  });
  const [otherFilters, setOtherFilters] = useState({
    q: "",
    provider: "",
    mediaType: "",
    favorite: false,
    playlistId: "",
    ownerId: "",
  });

  // Android Web Share Target staging state
  const [captureOpen, setCaptureOpen] = useState(false);
  const [sharedUrl, setSharedUrl] = useState("");
  const [sharedTitle, setSharedTitle] = useState("");
  const [sharedCookiesText, setSharedCookiesText] = useState("");
  const [sharedCookiesSource, setSharedCookiesSource] = useState("android_share");

  // Register Service Worker for Android PWA Share Target & Offline Playback
  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
  }, []);

  // Inspect URL query for Android Share Target handoff (POST share_id or GET shared_url)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const shareId = params.get("share_id");
    const directUrl =
      params.get("shared_url") ||
      extractFirstUrl(params.get("url") || "") ||
      extractFirstUrl(params.get("text") || "");
    const title = params.get("shared_title") || params.get("title") || "";

    if (shareId) {
      consumeStagedShare(shareId).then((payload) => {
        if (!payload) return;
        if (payload.files && payload.files.length > 0) {
          setSharedCookiesText(payload.files[0].content);
          setSharedCookiesSource("android_share");
          setActiveTab("cookies");
        } else if (payload.text && looksLikeCookiePayload(payload.text)) {
          setSharedCookiesText(payload.text);
          setSharedCookiesSource("android_share");
          setActiveTab("cookies");
        } else {
          const resolved = payload.url || extractFirstUrl(payload.text);
          if (resolved) {
            setSharedUrl(resolved);
            setSharedTitle(payload.title || "");
            setCaptureOpen(true);
          }
        }
      });
      window.history.replaceState({}, "", "/");
    } else if (directUrl) {
      setSharedUrl(directUrl);
      setSharedTitle(title);
      setCaptureOpen(true);
      window.history.replaceState({}, "", "/");
    }
  }, []);

  const refreshOffline = useCallback(async () => {
    const list = await listOfflineItems();
    setOfflineEntries(list);
  }, []);

  const fetchMedia = useCallback(
    async (f = mediaFilters) => {
      const qs = new URLSearchParams({ scope: "own" });
      if (f.q) qs.set("q", f.q);
      if (f.provider) qs.set("provider", f.provider);
      if (f.mediaType) qs.set("media_type", f.mediaType);
      if (f.favorite) qs.set("favorite", "true");
      if (f.playlistId) qs.set("playlist_id", f.playlistId);
      const res = await apiFetch<{
        items: MediaItem[];
        providers: Array<{ badge: string; count: number }>;
        other_users_total?: number;
      }>(`/api/media?${qs.toString()}`);
      setMedia(res.items);
      setProviders(res.providers);
      if (typeof res.other_users_total === "number") {
        setOtherUsersMediaCount(res.other_users_total);
      }
    },
    [mediaFilters]
  );

  const fetchOtherMedia = useCallback(
    async (f = otherFilters) => {
      if (!user?.is_admin) return;
      const qs = new URLSearchParams({ scope: "others" });
      if (f.q) qs.set("q", f.q);
      if (f.provider) qs.set("provider", f.provider);
      if (f.mediaType) qs.set("media_type", f.mediaType);
      if (f.favorite) qs.set("favorite", "true");
      if (f.ownerId) qs.set("owner_id", f.ownerId);
      const res = await apiFetch<{
        items: MediaItem[];
        providers: Array<{ badge: string; count: number }>;
        owners?: MediaOwnerFacet[];
        other_users_total?: number;
      }>(`/api/media?${qs.toString()}`);
      setOtherMedia(res.items);
      setOtherProviders(res.providers);
      if (res.owners) setOtherOwners(res.owners);
      if (typeof res.other_users_total === "number") {
        setOtherUsersMediaCount(res.other_users_total);
      }
    },
    [otherFilters, user?.is_admin]
  );

  const fetchJobs = useCallback(async () => {
    const res = await apiFetch<DownloadJobItem[]>("/api/jobs");
    setJobs(res);
  }, []);

  const fetchCookies = useCallback(async () => {
    const res = await apiFetch<CookieProfileItem[]>("/api/cookies");
    setCookies(res);
  }, []);

  const fetchPlaylists = useCallback(async () => {
    const res = await apiFetch<PlaylistSummary[]>("/api/playlists");
    setPlaylists(res);
  }, []);

  // Boot check: system status + session auth
  useEffect(() => {
    (async () => {
      try {
        const st = await apiFetch<SystemStatus>("/api/system/status");
        setStatus(st);
        if (st.setup_completed) {
          try {
            const me = await apiFetch<UserProfile>("/api/auth/me");
            setUser(me);
          } catch {
            setUser(null);
          }
        }
      } catch {
      } finally {
        setBooting(false);
        void refreshOffline();
      }
    })();
  }, [refreshOffline]);

  // Load workspace data + subscribe to live SSE job updates once logged in
  useEffect(() => {
    if (!user) return;
    void fetchMedia();
    if (user.is_admin) void fetchOtherMedia();
    void fetchJobs();
    void fetchCookies();
    void fetchPlaylists();

    const es = new EventSource("/api/jobs/events", { withCredentials: true });
    es.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.event === "job_update" && msg.job) {
          setJobs((prev) => {
            const idx = prev.findIndex((j) => j.id === msg.job.id);
            if (idx === -1) return [msg.job, ...prev];
            const copy = [...prev];
            copy[idx] = msg.job;
            return copy;
          });
        } else if (msg.event === "job_completed" && msg.job) {
          setJobs((prev) => {
            const idx = prev.findIndex((j) => j.id === msg.job.id);
            if (idx === -1) return [msg.job, ...prev];
            const copy = [...prev];
            copy[idx] = msg.job;
            return copy;
          });
          void fetchMedia();
          if (user.is_admin) void fetchOtherMedia();
        }
      } catch {}
    };
    return () => es.close();
  }, [user, fetchMedia, fetchOtherMedia, fetchJobs, fetchCookies, fetchPlaylists]);

  if (booting) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-50 dark:bg-zinc-950">
        <Loader2 className="h-6 w-6 animate-spin text-zinc-500" />
      </div>
    );
  }

  if (status && !status.setup_completed) {
    return (
      <SetupWizard
        status={status}
        onComplete={(u) => {
          setStatus((prev) => (prev ? { ...prev, setup_completed: true } : prev));
          setUser(u);
        }}
      />
    );
  }

  if (!user) {
    return <LoginPage status={status} onLogin={setUser} />;
  }

  const activeJobCount = jobs.filter((j) =>
    ["queued", "probing", "downloading", "muxing", "transcoding_abr", "uploading"].includes(
      j.status
    )
  ).length;

  const offlineIds = new Set(offlineEntries.map((e) => e.mediaId));

  return (
    <>
      <AppShell
        activeTab={activeTab}
        onTabChange={(t) => {
          if (t !== "library") setActivePlaylistFilter("");
          setSelectedMediaId(null);
          setActiveTab(t);
        }}
        user={user}
        status={status}
        activeJobCount={activeJobCount}
        offlineCount={offlineEntries.length}
        otherUsersMediaCount={otherUsersMediaCount}
        onOpenCapture={() => {
          setSharedUrl("");
          setSharedTitle("");
          setCaptureOpen(true);
        }}
        onLogout={async () => {
          await apiFetch("/api/auth/logout", { method: "POST" });
          setUser(null);
        }}
      >
        {activeTab === "library" && (
          <LibraryPage
            key="own"
            scope="own"
            items={media}
            providers={providers}
            playlists={playlists}
            offlineIds={offlineIds}
            selectedMediaId={selectedMediaId}
            onSelectMedia={setSelectedMediaId}
            onOpenShare={setShareTargetMedia}
            activePlaylistFilter={activePlaylistFilter}
            onClearPlaylistFilter={() => setActivePlaylistFilter("")}
            onQueryChange={(filters) => {
              setMediaFilters(filters);
              void fetchMedia(filters);
            }}
            onRefresh={() => void fetchMedia()}
            onOfflineChanged={() => void refreshOffline()}
          />
        )}

        {activeTab === "others" && user.is_admin && (
          <LibraryPage
            key="others"
            scope="others"
            items={otherMedia}
            providers={otherProviders}
            owners={otherOwners}
            playlists={playlists}
            offlineIds={offlineIds}
            selectedMediaId={selectedMediaId}
            onSelectMedia={setSelectedMediaId}
            onOpenShare={setShareTargetMedia}
            activePlaylistFilter=""
            onClearPlaylistFilter={() => {}}
            onQueryChange={(filters) => {
              setOtherFilters(filters);
              void fetchOtherMedia(filters);
            }}
            onRefresh={() => void fetchOtherMedia()}
            onOfflineChanged={() => void refreshOffline()}
          />
        )}

        {activeTab === "queue" && (
          <QueuePage
            jobs={jobs}
            onRefresh={() => void fetchJobs()}
            onOpenMedia={(mediaId) => {
              setSelectedMediaId(mediaId);
              setActiveTab("library");
              void fetchMedia();
            }}
          />
        )}

        {activeTab === "cookies" && (
          <CookiesPage
            profiles={cookies}
            initialRawCookies={sharedCookiesText}
            initialSource={sharedCookiesSource}
            onRefresh={() => {
              setSharedCookiesText("");
              void fetchCookies();
            }}
          />
        )}

        {activeTab === "playlists" && (
          <PlaylistsPage
            playlists={playlists}
            onRefresh={() => void fetchPlaylists()}
            onOpenPlaylist={(playlistId) => {
              setActivePlaylistFilter(playlistId);
              setActiveTab("library");
            }}
          />
        )}

        {activeTab === "offline" && (
          <OfflinePage
            entries={offlineEntries}
            onRefresh={() => void refreshOffline()}
          />
        )}

        {activeTab === "settings" && <SettingsPage user={user} />}
      </AppShell>

      <CaptureSheet
        open={captureOpen}
        initialUrl={sharedUrl}
        initialTitle={sharedTitle}
        cookieProfiles={cookies}
        onClose={() => {
          setCaptureOpen(false);
          setSharedUrl("");
          setSharedTitle("");
        }}
        onQueued={() => {
          void fetchJobs();
          setActiveTab("queue");
        }}
        onOpenCookieImport={() => setActiveTab("cookies")}
      />

      <ShareModal
        media={shareTargetMedia}
        onClose={() => setShareTargetMedia(null)}
      />
    </>
  );
}
export default App;
