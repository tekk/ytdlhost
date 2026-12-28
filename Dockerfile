# =============================================================================
# Stage 1: Build Ultra-Modern React PWA Frontend
# =============================================================================
FROM node:24-alpine AS frontend-builder

WORKDIR /build/frontend
RUN npm install -g pnpm@10.12.1

COPY frontend/package.json frontend/pnpm-lock.yaml* frontend/pnpm-workspace.yaml* ./
RUN pnpm config set dangerously-allow-all-builds true && (if [ -f pnpm-lock.yaml ]; then pnpm install --frozen-lockfile; else pnpm install; fi)

COPY frontend/ ./
RUN pnpm build

# =============================================================================
# Stage 2: Build gosu from source with latest Go stdlib (>= 1.26.12 / 1.27.5)
# =============================================================================
FROM golang:1.27.5-alpine AS gosu-builder

ARG TARGETARCH
RUN apk add --no-cache git \
    && git clone --depth 1 https://github.com/tianon/gosu.git /src/gosu \
    && cd /src/gosu \
    && go mod edit -go=1.27.5 \
    && go get -u ./... \
    && go mod tidy \
    && CGO_ENABLED=0 GOOS=linux GOARCH="${TARGETARCH:-amd64}" \
       go build -trimpath -ldflags="-d -s -w" -o /out/gosu .

# =============================================================================
# Stage 3: Runtime (Python 3.13 + FastAPI + yt-dlp + FFmpeg + Deno)
# =============================================================================
FROM python:3.13-slim-bookworm AS runtime

ARG TARGETARCH
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PATH="/root/.deno/bin:/usr/local/bin:${PATH}"

RUN apt-get update \
    && apt-get upgrade -y \
    && apt-get install -y --no-install-recommends \
       ca-certificates \
       curl \
       ffmpeg \
       unzip \
    && rm -rf /var/lib/apt/lists/*

COPY --from=gosu-builder /out/gosu /usr/local/bin/gosu

# Install Deno (required by modern yt-dlp YouTube EJS extractor)
RUN set -eux; \
    case "${TARGETARCH:-amd64}" in \
      amd64) DENO_ARCH="x86_64-unknown-linux-gnu" ;; \
      arm64) DENO_ARCH="aarch64-unknown-linux-gnu" ;; \
      *) echo "Unsupported arch: ${TARGETARCH}"; exit 1 ;; \
    esac; \
    curl -fsSL "https://github.com/denoland/deno/releases/latest/download/deno-${DENO_ARCH}.zip" -o /tmp/deno.zip; \
    unzip -q /tmp/deno.zip -d /usr/local/bin; \
    rm -f /tmp/deno.zip; \
    chmod +x /usr/local/bin/deno; \
    deno --version

# Install uv for fast, deterministic Python dependency installation
COPY --from=ghcr.io/astral-sh/uv:latest /uv /usr/local/bin/uv

WORKDIR /app

COPY backend/pyproject.toml ./
RUN uv pip install --system --no-cache -r pyproject.toml

COPY backend/app ./app
COPY backend/entrypoint.sh ./entrypoint.sh
COPY --from=frontend-builder /build/frontend/dist ./static

RUN chmod +x /app/entrypoint.sh \
    && mkdir -p /data/media /data/tmp \
    && chmod 755 /data /data/media /data/tmp

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8080/api/health || exit 1

ENTRYPOINT ["/app/entrypoint.sh"]
