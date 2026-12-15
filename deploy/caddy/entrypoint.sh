#!/bin/sh
set -eu

DOMAIN="${DOMAIN:-localhost}"
TLS_MODE="${TLS_MODE:-auto}"
HTTPS_PORT="${HTTPS_PORT:-443}"
CADDYFILE="/etc/caddy/Caddyfile"

is_local_host() {
  case "$1" in
    localhost|127.0.0.1|::1|*.local|*.lan|*.home|*.home.arpa|*.internal)
      return 0
      ;;
    *)
      # Match plain IPv4 addresses
      if echo "$1" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$'; then
        return 0
      fi
      return 1
      ;;
  esac
}

TLS_DIRECTIVE=""
SITE_ADDR="https://${DOMAIN}"
HTTP_ADDR="http://${DOMAIN}"
if [ "$TLS_MODE" = "internal" ] || is_local_host "$DOMAIN"; then
  TLS_DIRECTIVE="tls internal {\n\t\ton_demand\n\t}"
  SITE_ADDR=":443"
  HTTP_ADDR=":80"
elif [ -n "${CADDY_EMAIL:-}" ]; then
  TLS_DIRECTIVE="tls ${CADDY_EMAIL}"
fi

ALT_SVC_HEADER=""
if [ "$HTTPS_PORT" != "443" ]; then
  ALT_SVC_HEADER="Alt-Svc \"h3=\\\":${HTTPS_PORT}\\\"; ma=2592000\""
fi

cat > "$CADDYFILE" <<EOF
{
	servers {
		protocols h1 h2 h3
	}
	admin off
}

${SITE_ADDR} {
	$(printf '%b' "$TLS_DIRECTIVE")

	encode zstd gzip

	header {
		Strict-Transport-Security "max-age=31536000; includeSubDomains"
		X-Content-Type-Options "nosniff"
		Referrer-Policy "strict-origin-when-cross-origin"
		${ALT_SVC_HEADER}
	}

	@sse path /api/jobs/events*
	handle @sse {
		reverse_proxy app:8080 {
			flush_interval -1
			header_up X-Request-Protocol {http.request.proto}
		}
	}

	handle {
		reverse_proxy app:8080 {
			header_up X-Request-Protocol {http.request.proto}
		}
	}
}

${HTTP_ADDR} {
	redir https://{host}{uri} permanent
}
EOF

exec caddy run --config "$CADDYFILE" --adapter caddyfile
