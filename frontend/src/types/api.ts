export interface SystemStatus {
  setup_completed: boolean;
  site_name: string;
  protocol: string;
  ytdlp_version: string;
  http3_hint: boolean;
}

export interface UserProfile {
  id: string;
  username: string;
  display_name: string;
  is_admin: boolean;
  session_id?: string | null;
  device_label?: string;
}

export interface UserSessionItem {
  id: string;
  device_label: string;
  ip_address: string | null;
  last_seen_at: string;
  created_at: string;
  is_current: boolean;
}

export interface ApiTokenItem {
  id: string;
  name: string;
  token_prefix: string;
  token?: string;
  scopes: string[];
  last_used_at: string | null;
  created_at: string;
}

export interface CookieProfileItem {
  id: string;
  label: string;
  primary_domain: string;
  domains: string[];
  cookie_count: number;
  cookie_names_preview: string[];
  earliest_expiry: string | null;
  latest_expiry: string | null;
  health: "valid" | "expiring_soon" | "expired" | "session";
  has_auth_cookies: boolean;
  source: string;
  last_used_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CookiePreviewResult {
  primary_domain: string;
  domains: string[];
  cookie_count: number;
  cookie_names_preview: string[];
  earliest_expiry: string | null;
  latest_expiry: string | null;
  health: "valid" | "expiring_soon" | "expired" | "session";
  has_auth_cookies: boolean;
}

export interface ProbeFormat {
  format_id: string;
  ext: string;
  height: number;
  width: number;
  fps: number;
  vcodec: string;
  acodec: string;
  tbr: number;
  vbr: number;
  abr: number;
  asr: number;
  filesize: number;
  format_note: string;
  language: string;
  dynamic_range: string;
}

export interface ProbePlaylistEntry {
  index: number;
  id: string;
  title: string;
  url: string;
  duration_sec: number;
  uploader: string;
  thumbnail_url: string | null;
}

export interface ProbeResult {
  is_playlist: boolean;
  id?: string;
  title: string;
  description?: string;
  uploader: string;
  uploader_url?: string;
  channel?: string;
  duration_sec?: number;
  thumbnail_url?: string | null;
  extractor: string;
  extractor_key: string;
  provider_badge: string;
  webpage_url: string;
  tags?: string[];
  chapters?: Array<{ title: string; start_time: number; end_time: number }>;
  subtitles?: Array<{ lang: string; name: string; auto: boolean }>;
  video_formats?: ProbeFormat[];
  audio_formats?: ProbeFormat[];
  muxed_formats?: ProbeFormat[];
  recommended_abr_ladder?: number[];
  entries?: ProbePlaylistEntry[];
  entry_count?: number;
  matched_cookie_profile?: {
    id: string;
    label: string;
    primary_domain: string;
  } | null;
}

export interface MediaTrackItem {
  id: string;
  track_type: "video" | "audio" | "abr_variant" | "muxed";
  label: string;
  height: number | null;
  width: number | null;
  fps: number | null;
  bitrate_kbps: number;
  vcodec: string;
  acodec: string;
  file_path: string;
  size_bytes: number;
}

export interface MediaOwnerFacet {
  id: string;
  username: string;
  display_name: string;
  count: number;
}

export interface MediaItem {
  id: string;
  owner_id?: string;
  owner_username?: string | null;
  owner_display_name?: string | null;
  is_own?: boolean;
  title: string;
  description: string;
  uploader: string;
  uploader_url: string;
  channel: string;
  source_url: string;
  webpage_url: string;
  extractor: string;
  extractor_key: string;
  provider_badge: string;
  external_id: string;
  media_type: "video" | "audio" | "abr";
  duration_sec: number;
  width: number;
  height: number;
  fps: number;
  vcodec: string;
  acodec: string;
  total_size_bytes: number;
  storage_backend: "local" | "s3";
  has_abr: boolean;
  has_download_file: boolean;
  has_thumbnail: boolean;
  subtitles: Array<{ lang: string; label: string; file: string; auto?: boolean }>;
  chapters: Array<{ title: string; start_time: number; end_time: number }>;
  tags: string[];
  used_cookie_profile_id: string | null;
  is_favorite: boolean;
  view_count: number;
  stream_url: string;
  abr_url: string | null;
  download_url: string | null;
  thumbnail_url: string | null;
  tracks?: MediaTrackItem[];
  created_at: string;
  updated_at: string;
}

export interface DownloadJobItem {
  id: string;
  user_id: string;
  url: string;
  title: string;
  extractor: string;
  thumbnail_url: string | null;
  mode: "abr" | "single" | "audio";
  status:
    | "queued"
    | "probing"
    | "downloading"
    | "muxing"
    | "transcoding_abr"
    | "uploading"
    | "completed"
    | "failed"
    | "cancelled";
  phase_detail: string;
  progress: number;
  speed_bps: number | null;
  eta_sec: number | null;
  downloaded_bytes: number | null;
  total_bytes: number | null;
  options: Record<string, unknown>;
  cookie_profile_id: string | null;
  media_id: string | null;
  error_message: string | null;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
}

export interface PlaylistSummary {
  id: string;
  name: string;
  description: string;
  item_count: number;
  created_at: string;
  updated_at: string;
}

export interface ShareLinkItem {
  id: string;
  media_id: string;
  slug: string;
  share_path: string;
  title_override: string | null;
  media_title: string | null;
  has_password: boolean;
  allow_download: boolean;
  expires_at: string | null;
  max_views: number | null;
  view_count: number;
  is_active: boolean;
  created_at: string;
}

export interface PublicSharePayload {
  slug: string;
  locked: boolean;
  token?: string;
  title: string;
  description?: string;
  uploader?: string;
  provider_badge: string;
  media_type?: "video" | "audio" | "abr";
  duration_sec?: number;
  width?: number;
  height?: number;
  allow_download?: boolean;
  has_abr?: boolean;
  stream_url?: string;
  abr_url?: string | null;
  download_url?: string | null;
  thumbnail_url?: string | null;
  subtitles?: Array<{ lang: string; label: string; url: string; auto?: boolean }>;
  chapters?: Array<{ title: string; start_time: number; end_time: number }>;
  tracks?: Array<{
    label: string;
    height: number | null;
    width: number | null;
    fps: number | null;
    bitrate_kbps: number;
    track_type: string;
  }>;
}

export interface SystemInfo {
  site_name: string;
  protocol: string;
  versions: {
    app: string;
    yt_dlp: string;
    ffmpeg: string;
    deno: string;
  };
  runtime: {
    puid: number;
    pgid: number;
    media_root: string;
    temp_root: string;
    public_url: string;
  };
  storage: {
    backend: "local" | "s3";
    media_root: string;
    s3_endpoint_url: string;
    s3_bucket: string;
    s3_region: string;
    s3_prefix: string;
    s3_force_path_style: boolean;
    has_s3_credentials: boolean;
    health: {
      backend: string;
      ok: boolean;
      free_bytes?: number;
      total_bytes?: number;
      used_bytes?: number;
      error?: string;
    };
  };
  downloads: {
    default_mode: "abr" | "single" | "audio";
    abr_ladder: number[];
    preferred_vcodec: string;
    preferred_acodec: string;
    container: string;
    audio_format: string;
    max_concurrent: number;
    embed_subtitles: boolean;
    embed_chapters: boolean;
    sponsorblock: boolean;
    keep_flat_mp4_with_abr: boolean;
    proxy_url: string;
    user_agent: string;
  };
  embeddings: {
    provider: "local" | "openai";
    api_url: string;
    model: string;
    has_api_key: boolean;
  };
}
