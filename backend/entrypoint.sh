#!/bin/sh
set -eu

PUID="${PUID:-1000}"
PGID="${PGID:-1000}"
MEDIA_ROOT="${MEDIA_ROOT:-/data/media}"
TEMP_ROOT="${TEMP_ROOT:-/data/tmp}"

mkdir -p "$MEDIA_ROOT" "$TEMP_ROOT"

if [ "$(id -u)" = "0" ]; then
  # Create or reconcile runtime group/user cleanly for Synology / NFS permissions
  if ! getent group "$PGID" >/dev/null 2>&1; then
    groupadd -g "$PGID" ytdlhost
  fi
  if ! id -u ytdlhost >/dev/null 2>&1; then
    useradd -u "$PUID" -g "$PGID" -M -s /bin/sh ytdlhost
  else
    CURRENT_UID=$(id -u ytdlhost)
    if [ "$CURRENT_UID" != "$PUID" ]; then
      usermod -u "$PUID" ytdlhost || true
    fi
    usermod -g "$PGID" ytdlhost || true
  fi

  # Avoid slow recursive chown over multi-terabyte NFS shares; adjust top-level dirs if needed
  for dir in /data "$MEDIA_ROOT" "$TEMP_ROOT"; do
    if [ -d "$dir" ]; then
      OWNER=$(stat -c '%u:%g' "$dir" 2>/dev/null || echo "")
      if [ "$OWNER" != "${PUID}:${PGID}" ]; then
        chown "${PUID}:${PGID}" "$dir" || true
      fi
    fi
  done

  exec gosu "${PUID}:${PGID}" uvicorn app.main:app \
    --host 0.0.0.0 \
    --port 8080 \
    --proxy-headers \
    --forwarded-allow-ips="*"
else
  exec uvicorn app.main:app \
    --host 0.0.0.0 \
    --port 8080 \
    --proxy-headers \
    --forwarded-allow-ips="*"
fi
