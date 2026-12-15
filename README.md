# ytdlhost

Self-hosted, private, open-source **YTDLnis-like** media archiver, Android PWA Share Target, encrypted cookie vault, and YouTube-style **Adaptive Bitrate (ABR)** streamer.

Designed with a minimalist monochromatic icon/badge/glyph UI (dark & light mode), native **HTTP/3 (QUIC)** support via Caddy v2, **PostgreSQL + pgvector** semantic search, and first-class support for **Synology NAS** (DSM Container Manager / NFS) and **Coolify**.

## Highlights

- **Android PWA Web Share Target**: Install the PWA on Android and share links from YouTube, TikTok, Instagram, X, Reddit, Vimeo, or any browser directly to `ytdlhost` via Android's native Share Sheet (`POST /share-target`).
- **Encrypted Android Cookie Vault**: Share `.txt` / `.json` cookie exports directly to the PWA via Android Share Sheet, upload/paste Netscape or Cookie-Editor JSON exports, use the mobile bookmarklet, or push cookies over HTTPS via API token + QR code (`POST /api/cookies/push`). Encrypted at rest with **AES-256-GCM** and auto-matched per domain.
- **1,000+ Providers via `yt-dlp` + Deno**: Full YTDLnis-style format inspection (video codecs, fps, audio streams, subtitles, chapters, SponsorBlock, trim ranges, and flat playlist batch selection).
- **Adaptive Bitrate (ABR) Engine**: Download separate video bitrate rungs (`2160p`/`1440p`/`1080p`/`720p`/`480p`/`360p`) + audio and package them into multi-variant fMP4 HLS (`master.m3u8`) — stream-copying native H.264/AAC rungs where available and transcoding missing tiers cleanly with aligned keyframes. Includes a custom **YouTube-style ABR player** with `Auto` bitrate adaptation, bandwidth simulator, and **Stats for Nerds** telemetry.
- **Local Offline Device Storage**: Save single files or a chosen ABR quality rung inside the PWA's Cache Storage (`ytdlhost-offline-media-v1`) for airplane-mode offline playback.
- **Private & Shareable**: Argon2id accounts, session management, personal API tokens, and share links (`/s/<slug>`) with optional passwords, expiry, view limits, download toggle, and OpenGraph cards.
- **Flexible Storage & Embeddings**: Local/NFS storage (EXDEV-safe atomic copy+fsync+rename, `PUID`/`PGID` support) or S3-compatible buckets (MinIO, Cloudflare R2, AWS S3, Synology C2, Garage), plus **PostgreSQL 17 + `pgvector`** HNSW semantic & `pg_trgm` fuzzy search.
- **HTTP/3 (QUIC)**: Caddy v2 reverse proxy configured for `h1`, `h2`, and `h3` (`443/tcp` + `443/udp`).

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
