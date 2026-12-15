# Deploying ytdlhost on Synology NAS & Coolify

## Synology NAS (DSM 7.2+ Container Manager)

1. **Create Directories**:
   - In DSM **File Station**, create `/volume1/docker/ytdlhost/media` and `/volume1/docker/ytdlhost/tmp` (or point `HOST_MEDIA_DIR` to an NFS/SMB shared folder mount).
2. **Find `PUID` and `PGID`**:
   - SSH into your Synology NAS and run `id <your_user>` (usually `uid=1026(admin) gid=100(users)`).
3. **Configure `.env`**:
   - Copy `deploy/synology/.env.synology.example` to `.env`.
   - Keep `HTTPS_PORT=8443` (or another unused port) so it does not collide with DSM's built-in ports `80/443/5000/5001`.
   - Keep both `8443:443/tcp` **and** `8443:443/udp` published in Synology's firewall and router port forwarding for **HTTP/3 (QUIC)**.
4. **NFS / Cross-Mount Safety**:
   - `ytdlhost` downloads and transcodes inside `TEMP_ROOT` (`/data/tmp`) and copies + fsyncs + atomically renames into `MEDIA_ROOT` (`/data/media`), avoiding `EXDEV` cross-device link failures across Synology shared folders and NFS mounts.
5. **Android PWA Install on LAN**:
   - Use a real domain via Tailscale / DDNS + Synology/Caddy Let's Encrypt for instant browser trust and PWA installability (`Add to Home screen` + `Share Target`!).

## Coolify

1. Create a new **Docker Compose** resource pointing to your repo and set the compose file path to `compose.coolify.yaml`.
2. Coolify generates `SERVICE_PASSWORD_POSTGRES`, `SERVICE_PASSWORD_SECRET`, `SERVICE_PASSWORD_ENCRYPTION`, and binds `SERVICE_FQDN_APP` automatically to `app:8080`.
3. Enable HTTPS (and HTTP/3 in Coolify's proxy settings if using Caddy/Traefik v3) and mount persistent volumes or attach S3-compatible storage (R2 / MinIO / B2) in the Setup Wizard.
