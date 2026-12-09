#!/usr/bin/env bash
# Wire .env + infra/Caddyfile for HTTPS/WSS via Caddy + Let's Encrypt.
# Requires a DNS hostname → VM (your domain, or sslip.io via configure-sslip-tls.sh).
# For bare public-IP HTTP (no TLS), use configure-public-ip.sh instead.
#
# Usage:
#   DOMAIN=class.example.com PUBLIC_IP=203.0.113.10 ./scripts/configure-domain-tls.sh
#   DOMAIN=class.example.com PUBLIC_IP=203.0.113.10 ACME_EMAIL=you@example.com ./scripts/configure-domain-tls.sh
#   TURN443=1 DOMAIN=… PUBLIC_IP=… ./scripts/configure-domain-tls.sh   (TURN over TLS on 443, docs/TURN-443.md)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ENV_FILE="$ROOT/.env"
CADDYFILE="$ROOT/infra/Caddyfile"

if [[ -z "${DOMAIN:-}" || -z "${PUBLIC_IP:-}" ]]; then
  echo "Usage: DOMAIN=<hostname> PUBLIC_IP=<vps-public-ip> $0" >&2
  echo "Example: DOMAIN=class.example.com PUBLIC_IP=203.0.113.10 ACME_EMAIL=admin@example.com $0" >&2
  echo >&2
  echo "Let's Encrypt needs a hostname pointed at this VM." >&2
  echo "For free IP hostname TLS (sslip.io): PUBLIC_IP=… ./scripts/configure-sslip-tls.sh" >&2
  echo "For bare public-IP HTTP (no TLS): PUBLIC_IP=… ./scripts/configure-public-ip.sh" >&2
  exit 1
fi

# Strip scheme/path if someone pastes a URL
DOMAIN="${DOMAIN#https://}"
DOMAIN="${DOMAIN#http://}"
DOMAIN="${DOMAIN%%/*}"
DOMAIN="${DOMAIN%%:*}"

LIVEKIT_HOST="${LIVEKIT_HOST:-livekit.${DOMAIN}}"
ACME_EMAIL="${ACME_EMAIL:-}"

if [[ ! -f "$ENV_FILE" ]]; then
  cp "$ROOT/.env.example" "$ENV_FILE"
  chmod 600 "$ENV_FILE" 2>/dev/null || true
  echo "Created $ENV_FILE from .env.example"
fi

# Fresh random LiveKit key/secret, NEXTAUTH_SECRET and POSTGRES_PASSWORD whenever
# the current value is missing, a placeholder or known to have leaked. Written
# to the untracked .env only; never printed.
# shellcheck source=lib/secrets.sh
source "$ROOT/scripts/lib/secrets.sh"
ensure_env_secrets "$ENV_FILE"

upsert() {
  local key="$1"
  local val="$2"
  if grep -q "^${key}=" "$ENV_FILE"; then
    awk -v k="$key" -v v="$val" 'BEGIN{FS=OFS="="} $1==k {$0=k"="v} {print}' "$ENV_FILE" > "$ENV_FILE.tmp"
    mv "$ENV_FILE.tmp" "$ENV_FILE"
  else
    echo "${key}=${val}" >> "$ENV_FILE"
  fi
}

APP_URL_VAL="https://${DOMAIN}"
LK_URL="wss://${LIVEKIT_HOST}"

upsert DOMAIN "$DOMAIN"
upsert PUBLIC_IP "$PUBLIC_IP"
upsert APP_URL "$APP_URL_VAL"
upsert NEXT_PUBLIC_APP_URL "$APP_URL_VAL"
upsert NEXT_PUBLIC_LIVEKIT_URL "$LK_URL"
# Server→LiveKit stays on loopback (host networking)
upsert LIVEKIT_URL "ws://127.0.0.1:7880"
upsert LIVEKIT_INTERNAL_URL "http://127.0.0.1:7880"
upsert LIVEKIT_USE_EXTERNAL_IP "true"
upsert LIVEKIT_NODE_IP "$PUBLIC_IP"
upsert COOKIE_SECURE "true"
# Only Caddy (loopback) talks to the web app: never listen on the public NIC.
upsert WEB_HOSTNAME "127.0.0.1"
if [[ -n "$ACME_EMAIL" ]]; then
  upsert ACME_EMAIL "$ACME_EMAIL"
fi

# TURN over TLS on port 443 (docs/TURN-443.md). Opt-in, and sticky: once
# TURN443=1 is in .env, re-running this script keeps it. TURN443=0 turns it off.
if [[ -z "${TURN443:-}" ]]; then
  TURN443="$(grep -E '^TURN443=' "$ENV_FILE" | tail -1 | cut -d= -f2- || true)"
fi
TURN443="${TURN443:-0}"
if [[ "$TURN443" != "0" && "$TURN443" != "1" ]]; then
  echo "TURN443 must be 1 (on) or 0 (off)" >&2
  exit 1
fi
TURN_COMPOSE_FILE="docker-compose.yml:docker-compose.turn443.yml"
TURN_GLOBAL=""
TURN_SITES=""
if [[ "$TURN443" == "1" ]]; then
  if [[ -z "${TURN_DOMAIN:-}" ]]; then
    TURN_DOMAIN="$(grep -E '^TURN_DOMAIN=' "$ENV_FILE" | tail -1 | cut -d= -f2- || true)"
  fi
  TURN_DOMAIN="${TURN_DOMAIN:-turn.${DOMAIN}}"
  upsert TURN443 1
  upsert TURN_DOMAIN "$TURN_DOMAIN"
  # Every `docker compose` command in this folder now includes the overlay
  # (Caddy with the layer4 plugin). Without it the stock Caddy would refuse
  # this Caddyfile and the site would go down.
  upsert COMPOSE_FILE "$TURN_COMPOSE_FILE"
  if command -v getent >/dev/null 2>&1; then
    turn_ip="$(getent ahostsv4 "$TURN_DOMAIN" 2>/dev/null | awk '{print $1; exit}' || true)"
    if [[ -z "$turn_ip" ]]; then
      echo "Warning: ${TURN_DOMAIN} does not resolve yet. Add DNS ${TURN_DOMAIN} → ${PUBLIC_IP} before starting (Let's Encrypt needs it)." >&2
    elif [[ "$turn_ip" != "$PUBLIC_IP" ]]; then
      echo "Warning: ${TURN_DOMAIN} resolves to ${turn_ip}, expected ${PUBLIC_IP}." >&2
    fi
  fi
  TURN_GLOBAL="
	# TURN over TLS on 443 (TURN443=1, docs/TURN-443.md). Needs the Caddy image
	# with the layer4 plugin (docker-compose.turn443.yml). layer4 owns :443:
	# TLS for ${TURN_DOMAIN} is terminated here and passed to LiveKit's TURN on
	# 127.0.0.1:5349; every other connection goes to the HTTPS sites on :8443
	# (loopback, with the real client IP in a PROXY protocol header).
	https_port 8443
	# Redirects would otherwise point at :8443; explicit http:// block below.
	auto_https disable_redirects
	servers :8443 {
		listener_wrappers {
			proxy_protocol {
				allow 127.0.0.1/32
			}
			tls
		}
		timeouts {
			read_body 30s
			read_header 15s
			write 0
			idle 5m
		}
		keepalive_interval 30s
	}
	layer4 {
		:443 {
			@turn tls sni ${TURN_DOMAIN}
			route @turn {
				tls
				proxy 127.0.0.1:5349
			}
			route {
				proxy {
					proxy_protocol v2
					upstream 127.0.0.1:8443
				}
			}
		}
	}"
  TURN_SITES="

# HTTP → HTTPS (automatic redirects are off while layer4 owns :443).
http://${DOMAIN}, http://${LIVEKIT_HOST}, http://${TURN_DOMAIN} {
	redir https://{host}{uri} permanent
}

# Certificate for TURN over TLS (used by layer4 on :443). No web content.
${TURN_DOMAIN} {
	respond \"TURN only\" 404
}"
else
  upsert TURN443 0
  # Drop the overlay we added (leave any COMPOSE_FILE the admin set by hand).
  if grep -qx "COMPOSE_FILE=${TURN_COMPOSE_FILE}" "$ENV_FILE"; then
    ( umask 077; grep -vx "COMPOSE_FILE=${TURN_COMPOSE_FILE}" "$ENV_FILE" > "$ENV_FILE.tmp" )
    mv "$ENV_FILE.tmp" "$ENV_FILE"
    chmod 600 "$ENV_FILE"
  fi
fi

EMAIL_LINE="# email admin@example.com  # set ACME_EMAIL=… when running configure-domain-tls.sh"
if [[ -n "$ACME_EMAIL" ]]; then
  EMAIL_LINE="email ${ACME_EMAIL}"
fi

cat > "$CADDYFILE" << CADDY
# Caddy reverse proxy + automatic HTTPS (Let's Encrypt).
# Generated by scripts/configure-domain-tls.sh — re-run after DOMAIN / ACME_EMAIL changes.
#
# DNS required:
#   ${DOMAIN}         A/AAAA → ${PUBLIC_IP}
#   ${LIVEKIT_HOST}   A/AAAA → ${PUBLIC_IP}
#
# Bring up with TLS profile:
#   docker compose --profile tls up --build -d
#
# Firewall: open 80/tcp, 443/tcp, 7881/tcp, 50000–60000/udp; with TURN443 also 3478/udp
# (keep 5349/tcp closed: Caddy reaches LiveKit's TURN on loopback).
# Do NOT expose 3000 or 7880 publicly when using Caddy (signaling via WSS on livekit host).
# Media (WebRTC UDP/TCP) stays direct to LiveKit — Caddy cannot terminate UDP.

{
	${EMAIL_LINE}
	servers {
		timeouts {
			read_body 30s
			read_header 15s
			write 0
			idle 5m
		}
		keepalive_interval 30s
	}${TURN_GLOBAL}
}

${DOMAIN} {
	# HTTPS only from now on (this host is always served over TLS by Caddy).
	header Strict-Transport-Security "max-age=31536000"
	header -Server
	# Largest legitimate request is a whiteboard snapshot (~6 MB of base64),
	# except chat files (up to 20 MB, Dec 1) and whiteboard PDFs (up to 40 MB); the app caps other routes at
	# 1 MiB itself (apps/web/src/lib/bodyLimit.ts).
	@chatfile path_regexp chatfile ^/api/rooms/[^/]+/(chat-file|whiteboard/pdf|whiteboard/office)/?$
	request_body @chatfile {
		max_size 41MB
	}
	@notchatfile not path_regexp notchatfile ^/api/rooms/[^/]+/(chat-file|whiteboard/pdf|whiteboard/office)/?$
	request_body @notchatfile {
		max_size 8MB
	}
	# Never compress SSE: the encoder buffers it and Caddy logs an
	# incomplete response when the stream ends mid-chunk.
	@compressible not path */messages/stream
	encode @compressible zstd gzip
	# Hashed build assets never change: cache for a year.
	@immutable path /_next/static/*
	header @immutable Cache-Control "public, max-age=31536000, immutable"
	# Other static files: a day (unless the app set its own).
	@assets path /favicon.ico /favicon.svg /*.png /*.jpg /*.svg /*.webp /*.woff2 /*.ico
	header @assets ?Cache-Control "public, max-age=86400"
	# API answers are per user and live: never cached (unless the route says otherwise).
	@api path /api/*
	header @api ?Cache-Control "no-store"
	# Node cluster shares :3000 (WEB_WORKERS). Sticky is not required.
	reverse_proxy 127.0.0.1:3000 {
		flush_interval -1
		health_uri /api/health
		health_interval 10s
		health_timeout 3s
		transport http {
			keepalive 55s
			keepalive_idle_conns 512
			dial_timeout 10s
			read_timeout 0
			write_timeout 0
		}
	}
}

${LIVEKIT_HOST} {
	encode zstd gzip
	# WebSocket upgrade is automatic in Caddy
	reverse_proxy 127.0.0.1:7880 {
		flush_interval -1
		transport http {
			keepalive 55s
			keepalive_idle_conns 256
			dial_timeout 10s
			read_timeout 0
			write_timeout 0
		}
	}
}${TURN_SITES}
CADDY

# Keep generated server configuration in sync on every setup path, including
# configure-sslip-tls.sh (which delegates to the domain setup). No services
# are started here. Secrets were ensured above; do not rotate them twice.
chmod 600 "$ENV_FILE"
ROTATE_SECRETS=0 "$ROOT/scripts/sync-livekit-keys.sh"

echo "Updated .env and infra/Caddyfile for HTTPS domain ${DOMAIN}:"
echo "  APP_URL=${APP_URL_VAL}"
echo "  NEXT_PUBLIC_LIVEKIT_URL=${LK_URL}"
echo "  COOKIE_SECURE=true"
echo "  LIVEKIT_USE_EXTERNAL_IP=true"
echo "  LIVEKIT_NODE_IP=${PUBLIC_IP}"
[[ -n "$ACME_EMAIL" ]] && echo "  ACME_EMAIL=${ACME_EMAIL}"
echo
echo "DNS (required for Let's Encrypt):"
echo "  ${DOMAIN}         → ${PUBLIC_IP}  (A or AAAA)"
echo "  ${LIVEKIT_HOST}   → ${PUBLIC_IP}  (A or AAAA)"
[[ "$TURN443" == "1" ]] && echo "  ${TURN_DOMAIN}   → ${PUBLIC_IP}  (A or AAAA)"
echo
echo "Next:"
echo "  docker compose --profile tls up --build -d"
if [[ "$TURN443" == "1" ]]; then
  echo "  (TURN over TLS on 443: COMPOSE_FILE in .env adds docker-compose.turn443.yml to every"
  echo "   docker compose command here. DNS ${TURN_DOMAIN} → ${PUBLIC_IP} too. Then: ./scripts/check-turn443.sh)"
fi
echo
echo "Firewall reminder (with Caddy):"
echo "  Open:  80/tcp, 443/tcp, 7881/tcp, 50000-60000/udp"
[[ "$TURN443" == "1" ]] && echo "  TURN:  3478/udp open; keep 5349/tcp CLOSED (Caddy reaches it on loopback)"
echo "  Close publicly: 3000/tcp, 7880/tcp (proxied via Caddy), 5432, 6379"
echo "See docs/DEPLOY-CADDY.md"
