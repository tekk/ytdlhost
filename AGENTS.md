# AGENTS.md

Guidance for AI coding agents working in the `ytdlhost` repository.

## Project Overview

`ytdlhost` is a self-hosted, private, open-source **YTDLnis-style** media archiver, Android PWA Web Share Target, encrypted cookie vault, and YouTube-style **Adaptive Bitrate (ABR)** HLS streaming server.

- **Backend**: Python 3.12+ (`3.13` in Docker), FastAPI, SQLAlchemy 2.0 (`asyncpg`), PostgreSQL 17 (`pgvector` + `pg_trgm`), `yt-dlp` + `deno` (YouTube EJS runtime), `ffmpeg` / `ffprobe`, `boto3`, `cryptography` (AES-256-GCM), `argon2-cffi`.
- **Frontend**: React 19, TypeScript 5.7, Vite 6, Tailwind CSS v4, `hls.js`, `lucide-react`, `qrcode`, Service Worker (`public/sw.js`) + PWA manifest (`public/manifest.webmanifest`).
- **Reverse Proxy / Transport**: Native HTTP/3 (`h3` over `443/udp` + `443/tcp`) via Caddy v2 (`compose.yaml`) or Traefik v3 on Coolify (`compose.coolify.yaml`).

---

## Repository Layout

```text
├── Dockerfile                 # Multi-stage build: Node 24/pnpm frontend -> Python 3.13 + FFmpeg + Deno + uv runtime
├── compose.yaml               # Standalone production stack (Caddy HTTP/3 + app + pgvector + optional MinIO s3 profile)
├── compose.coolify.yaml       # Coolify stack (Traefik v3 terminates TLS/HTTP3 -> app:8080 + pgvector)
├── compose.dev.yaml           # Local dev PostgreSQL 17 + pgvector on 127.0.0.1:5433
├── deploy/
│   ├── caddy/entrypoint.sh    # Dynamic Caddyfile generator (public ACME TLS or internal on-demand TLS + Alt-Svc h3)
│   └── synology/              # Synology DSM Container Manager / NFS / PUID-PGID setup docs
├── backend/
│   ├── pyproject.toml         # Python dependencies & pytest asyncio configuration
│   ├── entrypoint.sh          # PUID/PGID privilege drop via gosu + uvicorn startup on :8080
│   ├── app/
│   │   ├── main.py            # Lifespan DB/extension init, routers, /s/{slug} OG tags, /share-target fallback, SPA serving
│   │   ├── config.py          # Pydantic settings (env vars)
│   │   ├── db.py              # AsyncEngine & session factory + CREATE EXTENSION vector, pg_trgm
│   │   ├── models.py          # User, UserSession, ApiToken, SystemConfig, CookieProfile, MediaItem, MediaTrack, DownloadJob, Playlist, ShareLink
│   │   ├── security.py        # Argon2id hashing, session/API tokens, AES-256-GCM vault helpers
│   │   ├── routers/           # auth, cookies, downloads, media, playlists, shares, system
│   │   └── services/
│   │       ├── downloader.py  # yt-dlp probe/download, ABR fMP4 HLS packager, multi-lang subtitle mux/extract
│   │       ├── jobs.py        # Async worker queue, cancellation, progress tracking, DB persistence
│   │       ├── cookies.py     # Netscape & JSON cookie parser, health check, domain matcher, ephemeral temp cookie context
│   │       ├── storage.py     # Unified LocalNFSStorage (EXDEV-safe atomic write) & S3Storage + HTTP Range parser
│   │       ├── embeddings.py  # Deterministic local 384-d hashing vectorizer & OpenAI-compatible embedding client
│   │       └── runtime_settings.py
│   └── tests/                 # pytest async integration & real-FFmpeg packaging tests
└── frontend/
    ├── public/
    │   ├── manifest.webmanifest # PWA install & Android Web Share Target (URLs + .txt/.json cookie files)
    │   └── sw.js                # Share Target POST interceptor (IndexedDB bridge) + Offline media Cache Storage
    └── src/
        ├── components/        # AbrPlayer, AppShell, CaptureSheet, ShareModal, Icons, ThemeToggle, QrCodeSvg
        ├── pages/             # SetupWizard, LoginPage, LibraryPage, QueuePage, CookiesPage, PlaylistsPage, OfflinePage, SettingsPage, PublicSharePage
        ├── lib/               # api, formatters, offlineStore, protocol (HTTP/3 PerformanceObserver), shareBridge, subtitles (WebVTT/SRT parser)
        └── types/api.ts       # Shared TypeScript API contracts
```

---

## Build, Test & Verification Commands

Always verify both frontend compilation and backend tests before committing code changes.

### 1. Frontend Typecheck & Production Build
```bash
cd frontend
pnpm install
pnpm build   # Runs `tsc -b && vite build`
```
- TypeScript `noUnusedLocals` / `noUnusedParameters` are enforced by `tsc -b`; remove unused imports/state before building.
- Keep `frontend/pnpm-workspace.yaml` (`allowBuilds` for `esbuild` and `@tailwindcss/oxide`) intact so pnpm v10/v12 builds cleanly locally and in Docker.

### 2. Backend Test Suite (`pytest` + `pgvector` + `ffmpeg`)
Start the dev `pgvector` container on port `5433`, run `pytest`, and tear it down:
```bash
docker compose -f compose.dev.yaml up -d --wait
cd backend
.venv/bin/pytest -v
cd ..
docker compose -f compose.dev.yaml down -v
```
- If `.venv` is not created yet: `cd backend && uv venv .venv && uv pip install -e ".[dev]"`.
- `tests/test_abr_and_probe.py` runs real `ffmpeg` / `ffprobe` commands to validate fMP4 HLS packaging, RFC 6381 codec tags, multi-language container subtitle embedding (`mov_text` / `srt`), and embedded subtitle extraction.

### 3. Container Build Check
```bash
docker build -t ytdlhost:test .
```
- Do **not** add `readme = "../README.md"` to `backend/pyproject.toml`; inside `Dockerfile`, `backend/pyproject.toml` is copied into `/app/pyproject.toml` without parent paths.

---

## Architectural & UX Invariants

1. **Minimalist Monochromatic Design System**:
   - Maintain a crisp `zinc` palette supporting both **dark** and **light** modes (`dark:` Tailwind classes).
   - Use **at most 2 functional accent colors**: `emerald-500` (active state, primary telemetry, healthy status) and `red-500` (errors, destructive actions, favorites). Avoid multi-color gradients or decorative clutter; prefer compact monospace badges, glyphs, and icons (`lucide-react`).

2. **ABR HLS Packaging & Playback (`downloader.py`, `media.py`, `shares.py`, `AbrPlayer.tsx`)**:
   - fMP4 HLS (`init.mp4` + `seg_%04d.m4s`) frequently reports `level = -99` when `ffprobe` inspects `init.mp4` alone. Always preserve valid positive hex H.264 levels in `_rfc6381_video_codec` (e.g. `avc1.640028`) and keep `sanitize_m3u8_codecs` active when serving `.m3u8` files.
   - Portrait videos (`width < height`) must scale by short edge (`scale={target_h}:-2`) rather than height.
   - Password-protected public shares (`/api/public/shares/{slug}/abr/...`) must propagate `?st=<token>` onto both segment/playlist lines and `URI="..."` attributes (`#EXT-X-MAP`, `#EXT-X-MEDIA`) in `.m3u8` responses.

3. **Multi-Language Subtitles (Container Metadata + Web Player)**:
   - When downloading subtitles, resolve **all** manual languages (`info["subtitles"]`, excluding `live_chat`/`danmaku`) plus native automatic captions while filtering out YouTube `&tlang=` machine-translation URL floods (prevents `HTTP 429`).
   - Always **embed all downloaded subtitle tracks directly inside the media container** (`mov_text` for `.mp4`/`.m4a` with `-movflags +faststart`, `srt` for `.mkv`, `webvtt` for `.webm`) with ISO-639-2 `language`, `title`, and `handler_name` stream metadata (`embed_subtitles_into_container`), **and** extract any pre-existing embedded text subtitle streams to `subs/{lang}.vtt` (`extract_embedded_subtitles_to_vtt`).
   - Keep sidecar `subs/{lang}.vtt` files (and HLS `#EXT-X-MEDIA:TYPE=SUBTITLES` playlists) alongside container-embedded tracks because Chromium `<video>` does not expose MP4 `mov_text` tracks to `HTMLMediaElement.textTracks`.
   - In `AbrPlayer.tsx`, keep `Hls` configured with `renderTextTracksNatively: false` and `hls.subtitleDisplay = false` (and `<track>` elements `disabled` outside native `<video>`-only fullscreen) so captions are rendered once by the custom cue overlay (`frontend/src/lib/subtitles.ts`).

4. **Admin Multi-User Scope Isolation**:
   - Regular users only access their own `MediaItem` records (`scope=own`).
   - Administrators (`user.is_admin`, e.g. `@admin`) keep their personal downloads in **Library** (`scope=own`) and view other accounts' downloads separately in the **Users** view (`scope=others`, filterable by `owner_id`), with playback/share/stream access permitted via `_can_access_media`.

5. **Storage & Security Hygiene**:
   - All media file reads/writes in routers and workers must go through the `StorageBackend` abstraction (`LocalNFSStorage` or `S3Storage`) so both Local/NFS (Synology) and S3 deployments work identically.
   - Cookie contents must always be encrypted at rest via `encrypt_secret` (`AES-256-GCM`) and materialized to disk only via `ephemeral_cookie_file` inside `TEMP_ROOT` for the duration of a probe/download call.
   - **Never** commit `.env` files, cookie exports, API keys, passwords, or deployment tokens to git.
