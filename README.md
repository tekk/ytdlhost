# ytdlhost

Self-hosted, private, open-source **YTDLnis-like** media archiver, Android PWA Share Target, encrypted cookie vault, and YouTube-style **Adaptive Bitrate (ABR)** streamer.

Designed with a minimalist monochromatic icon/badge/glyph UI (dark & light mode), native **HTTP/3 (QUIC)** support via Caddy v2 or Coolify Traefik v3, **PostgreSQL + pgvector** semantic search, multi-language subtitles embedded directly inside the video container, and first-class support for **Synology NAS** (DSM Container Manager / NFS) and **Coolify**.

---

## Launch Film & Showcase (`/brag`)

[![Watch the ytdlhost Launch Video](project-media/brag.jpg)](project-media/brag.mp4)

- **Launch Video (MP4, 1080p 30fps)**: [`project-media/brag.mp4`](project-media/brag.mp4)
- **Interactive Showcase Website**: [`project-media/index.html`](project-media/index.html)
- **Editable HyperFrames Composition**: [`project-media/brag/composition/index.html`](project-media/brag/composition/index.html) ([plan](project-media/brag/brag-plan.md) · [brief](project-media/brag/composition-brief.md) · [share copy](project-media/brag/share-copy.txt))

---

## Screenshots

### YouTube-Style ABR HLS Player & Multi-Language Subtitle Controls
![ABR HLS Player & Multi-Language Subtitles](project-media/screenshot-player-subtitles.png)

### Semantic Media Library (Dark Mode · `HTTP/3`)
![Media Library Dark Mode](project-media/screenshot-library-dark.png)

### Capture Media & Adaptive Bitrate Ladder Inspector
![Capture Media Sheet](project-media/screenshot-capture-sheet.png)

### AES-256-GCM Encrypted Android Cookie Vault
![Encrypted Cookie Vault](project-media/screenshot-cookies-vault.png)

### Light Mode & Password / QR Share Links
![Light Mode & Share Modal](project-media/screenshot-share-light.png)

---

## Highlights

- **Android PWA Web Share Target**: Install the PWA on Android and share links from YouTube, TikTok, Instagram, X, Reddit, Vimeo, or any browser directly to `ytdlhost` via Android's native Share Sheet (`POST /share-target`).
- **Encrypted Android Cookie Vault**: Share `.txt` / `.json` cookie exports directly to the PWA via Android Share Sheet, upload/paste Netscape or Cookie-Editor JSON exports, use the mobile bookmarklet, or push cookies over HTTPS via API token + QR code (`POST /api/cookies/push`). Encrypted at rest with **AES-256-GCM** and auto-matched per domain.
- **1,000+ Providers via `yt-dlp` + Deno**: Full YTDLnis-style format inspection (video codecs, fps, audio streams, subtitles, chapters, SponsorBlock, trim ranges, and flat playlist batch selection).
- **Adaptive Bitrate (ABR) Engine**: Download separate video bitrate rungs (`2160p`/`1440p`/`1080p`/`720p`/`480p`/`360p`) + audio and package them into multi-variant fMP4 HLS (`master.m3u8`) — stream-copying native H.264/AAC rungs where available and transcoding missing tiers cleanly with aligned keyframes. Includes a custom **YouTube-style ABR player** with `Auto` bitrate adaptation, bandwidth simulator, and **Stats for Nerds** telemetry.
- **All-Language Container-Embedded Subtitles**: Downloads subtitles in **all available languages** (manual + native auto-captions), muxes them directly inside the video container metadata (`mov_text` in MP4/M4A, `srt` in MKV, `webvtt` in WebM with ISO-639-2 language tags), extracts pre-existing embedded subtitle streams, and renders searchable multi-language captions in the web player with size, backdrop, position, local `.vtt`/`.srt` import, and `±0.5s` sync controls.
- **Local Offline Device Storage**: Save single files or a chosen ABR quality rung (with subtitles) inside the PWA's Cache Storage (`ytdlhost-offline-media-v1`) for airplane-mode offline playback.
- **Private & Shareable**: Argon2id accounts, multi-user admin isolation (`@admin` separate `Users` view), session management, personal API tokens, and share links (`/s/<slug>`) with optional passwords, expiry, view limits, download toggle, QR codes, and OpenGraph cards.
- **Flexible Storage & Embeddings**: Local/NFS storage (EXDEV-safe atomic copy+fsync+rename, `PUID`/`PGID` support) or S3-compatible buckets (MinIO, Cloudflare R2, AWS S3, Synology C2, Garage), plus **PostgreSQL 17 + `pgvector`** HNSW semantic & `pg_trgm` fuzzy search.
- **HTTP/3 (QUIC)**: Caddy v2 (`compose.yaml`) and Coolify Traefik v3 (`compose.coolify.yaml`) configured for `h1`, `h2`, and `h3` (`443/tcp` + `443/udp`) with live client-side `PerformanceObserver` protocol detection.

## Quick Start (Standalone / HTTP/3)

1. Copy `.env.example` to `.env` and set strong random values for `SECRET_KEY`, `ENCRYPTION_KEY`, and `POSTGRES_PASSWORD`:
   ```bash
   cp .env.example .env
   ```
2. Launch the stack:
   ```bash
   docker compose up -d --build
   ```
3. Open `https://localhost` (or your `DOMAIN`) to run the **Setup Wizard**.

To include a local MinIO S3 container for testing S3 storage:
```bash
docker compose --profile s3 up -d --build
```

## Coolify Deployment

Use [`compose.coolify.yaml`](compose.coolify.yaml) as a Coolify Docker Compose resource. Coolify manages TLS and routes `SERVICE_FQDN_APP` directly to `app:8080` without port 80/443 conflicts.

## Synology NAS Deployment

See [`deploy/synology/README.md`](deploy/synology/README.md) and [`deploy/synology/.env.synology.example`](deploy/synology/.env.synology.example) for `PUID`/`PGID`, DSM port allocation (`8443:443/tcp` + `8443:443/udp`), and NFS volume instructions.

## License

[MIT](LICENSE)
