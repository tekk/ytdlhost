import {
  Activity,
  Cloud,
  Cookie,
  Film,
  HardDrive,
  Layers,
  Lock,
  Music,
  Share2,
  ShieldCheck,
  WifiOff,
  Zap,
} from "lucide-react";
import { useNegotiatedProtocol } from "../lib/protocol";

const PROVIDER_NAMES: Record<string, string> = {
  YT: "YouTube",
  YTM: "YT Music",
  TT: "TikTok",
  IG: "Instagram",
  X: "X / Twitter",
  RD: "Reddit",
  VM: "Vimeo",
  TW: "Twitch",
  SC: "SoundCloud",
  FB: "Facebook",
  BL: "Bilibili",
  BS: "Bluesky",
  DM: "Dailymotion",
  BC: "Bandcamp",
  KK: "Kick",
  RB: "Rumble",
  PT: "PeerTube",
  WEB: "Web",
};

export function ProviderGlyph({ badge }: { badge: string }) {
  const code = (badge || "WEB").toUpperCase();
  const title = PROVIDER_NAMES[code] || code;
  return (
    <span
      title={title}
      className="inline-flex items-center justify-center rounded border border-zinc-300 bg-zinc-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-zinc-800 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
    >
      {code}
    </span>
  );
}

export function ModeBadge({
  mode,
  height,
}: {
  mode: "video" | "audio" | "abr" | "single";
  height?: number;
}) {
  if (mode === "abr") {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
        <Layers className="h-2.5 w-2.5" />
        ABR{height ? ` · ${height}p` : ""}
      </span>
    );
  }
  if (mode === "audio") {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-zinc-300 bg-zinc-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-zinc-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
        <Music className="h-2.5 w-2.5" />
        AUDIO
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded border border-zinc-300 bg-zinc-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-zinc-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
      <Film className="h-2.5 w-2.5" />
      {height ? `${height}p` : "VIDEO"}
    </span>
  );
}

export function ProtocolBadge({ protocol }: { protocol: string }) {
  const effective = useNegotiatedProtocol(protocol);
  const isH3 = effective.includes("3");
  const title =
    protocol && effective !== protocol
      ? `Client transport: ${effective} (upstream proxy hop: ${protocol})`
      : `Negotiated transport: ${effective}`;
  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium ${
        isH3
          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
          : "border-zinc-300 bg-zinc-100 text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400"
      }`}
    >
      <Zap className="h-2.5 w-2.5" />
      {effective}
    </span>
  );
}

export function StorageGlyph({ backend }: { backend: "local" | "s3" }) {
  return (
    <span
      title={backend === "s3" ? "S3 Object Storage" : "Local / NFS Storage"}
      className="inline-flex items-center gap-1 rounded border border-zinc-300/80 px-1.5 py-0.5 font-mono text-[10px] text-zinc-600 dark:border-zinc-800 dark:text-zinc-400"
    >
      {backend === "s3" ? (
        <Cloud className="h-2.5 w-2.5" />
      ) : (
        <HardDrive className="h-2.5 w-2.5" />
      )}
      {backend.toUpperCase()}
    </span>
  );
}

export function OfflineGlyph() {
  return (
    <span
      title="Saved locally on this device for offline playback"
      className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-emerald-600 dark:text-emerald-400"
    >
      <WifiOff className="h-2.5 w-2.5" />
      LOCAL
    </span>
  );
}

export function CookieStatusBadge({
  health,
}: {
  health: "valid" | "expiring_soon" | "expired" | "session";
}) {
  if (health === "expired") {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-red-500/40 bg-red-500/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-red-600 dark:text-red-400">
        EXPIRED
      </span>
    );
  }
  if (health === "expiring_soon") {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-zinc-400 bg-zinc-200/70 px-1.5 py-0.5 font-mono text-[10px] font-medium text-zinc-800 dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-200">
        EXPIRING
      </span>
    );
  }
  if (health === "session") {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-zinc-300 px-1.5 py-0.5 font-mono text-[10px] text-zinc-600 dark:border-zinc-700 dark:text-zinc-400">
        SESSION
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
      <ShieldCheck className="h-2.5 w-2.5" />
      VALID
    </span>
  );
}

export { Activity, Cookie, Lock, Share2 };
