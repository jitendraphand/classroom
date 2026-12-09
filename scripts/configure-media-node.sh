#!/usr/bin/env bash
# Configure a standalone LiveKit MEDIA NODE (docs/MULTI-SERVER.md). Run on the
# media VM, in its clone of the repository. Writes, without starting anything:
#
#   .env                      MEDIA_DOMAIN, WEB_DOMAIN, PUBLIC_IP, this node's own
#                             LiveKit key pair (generated, never printed),
#                             COMPOSE_FILE / COMPOSE_PROFILES so a plain
#                             `docker compose up` starts the media services
#   infra/livekit-media.yaml  LiveKit config from infra/livekit-media.example.yaml
#                             (gitignored: holds the secret)
#   infra/Caddyfile.media-turn443   only with TURN443=1 (layer4 on :443)
#
# Usage:
#   MEDIA_DOMAIN=media2.school.example WEB_DOMAIN=class.school.example \
#   PUBLIC_IP=203.0.113.20 ./scripts/configure-media-node.sh
# Add TURN over TLS on 443 for this node (docs/TURN-443.md):
#   TURN443=1 TURN_DOMAIN=turn2.school.example MEDIA_DOMAIN=… WEB_DOMAIN=… PUBLIC_IP=… \
#   ./scripts/configure-media-node.sh
# Values are kept in .env, so a re-run needs no arguments. TURN443=0 turns TURN off.
# Optional: MEDIA_ID (default m2) and MEDIA_CAPACITY (default 200) for the
# LIVEKIT_SERVERS line it prints; LIVEKIT_EXCLUDE_IPS as on the main server.
# Then: docker compose up --build -d
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ENV_FILE="$ROOT/.env"
TEMPLATE="$ROOT/infra/livekit-media.example.yaml"
OUT="$ROOT/infra/livekit-media.yaml"
CADDY_TURN="$ROOT/infra/Caddyfile.media-turn443"

# shellcheck source=lib/secrets.sh
source "$ROOT/scripts/lib/secrets.sh"
# shellcheck source=lib/livekit.sh
source "$ROOT/scripts/lib/livekit.sh"

if [[ ! -f "$ENV_FILE" ]]; then
  ( umask 077; : > "$ENV_FILE" )
  echo "Created .env for this media node"
fi
chmod 600 "$ENV_FILE"

# A key missing from .env is empty, not an error (pipefail).
envval() { _env_get "$ENV_FILE" "$1" || true; }
# Arguments win; otherwise the value saved in .env by an earlier run.
from_env() { local v="${!1:-}"; [[ -n "$v" ]] || v="$(envval "$1")"; printf '%s' "$v"; }
MEDIA_DOMAIN="$(from_env MEDIA_DOMAIN)"
WEB_DOMAIN="$(from_env WEB_DOMAIN)"
PUBLIC_IP="$(from_env PUBLIC_IP)"
TURN443="$(from_env TURN443)"; TURN443="${TURN443:-0}"
TURN_DOMAIN="$(from_env TURN_DOMAIN)"
MEDIA_ID="${MEDIA_ID:-m2}"
MEDIA_CAPACITY="${MEDIA_CAPACITY:-200}"

host_re='^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+$'
for pair in "MEDIA_DOMAIN:$MEDIA_DOMAIN" "WEB_DOMAIN:$WEB_DOMAIN"; do
  name="${pair%%:*}"; val="${pair#*:}"
  if [[ -z "$val" ]]; then
    echo "Set $name (e.g. MEDIA_DOMAIN=media2.school.example WEB_DOMAIN=class.school.example)" >&2
    exit 1
  fi
  if [[ ! "$val" =~ $host_re ]]; then
    echo "$name must be a hostname like media2.school.example (got '$val')" >&2
    exit 1
  fi
done
if [[ ! "$PUBLIC_IP" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]]; then
  echo "Set PUBLIC_IP to this media node's public IPv4 address" >&2
  exit 1
fi
if [[ "$TURN443" != "0" && "$TURN443" != "1" ]]; then
  echo "TURN443 must be 1 (on) or 0 (off)" >&2
  exit 1
fi
if [[ "$TURN443" == "1" ]]; then
  TURN_DOMAIN="${TURN_DOMAIN:-turn.${MEDIA_DOMAIN}}"
  if [[ ! "$TURN_DOMAIN" =~ $host_re ]]; then
    echo "TURN_DOMAIN must be a hostname (got '$TURN_DOMAIN')" >&2
    exit 1
  fi
  if [[ "$TURN_DOMAIN" == "$MEDIA_DOMAIN" ]]; then
    echo "TURN_DOMAIN must differ from MEDIA_DOMAIN (Caddy routes :443 by hostname)" >&2
    exit 1
  fi
fi

_env_set "$ENV_FILE" MEDIA_DOMAIN "$MEDIA_DOMAIN"
_env_set "$ENV_FILE" WEB_DOMAIN "$WEB_DOMAIN"
_env_set "$ENV_FILE" PUBLIC_IP "$PUBLIC_IP"
_env_set "$ENV_FILE" TURN443 "$TURN443"
[[ "$TURN443" == "1" ]] && _env_set "$ENV_FILE" TURN_DOMAIN "$TURN_DOMAIN"
_env_set "$ENV_FILE" COMPOSE_PROFILES media

# This node's own key pair (the main server lists it in LIVEKIT_SERVERS).
generated=()
if [[ "${ROTATE_SECRETS:-0}" == "1" ]] || is_weak_value LIVEKIT_API_KEY "$(envval LIVEKIT_API_KEY)"; then
  _env_set "$ENV_FILE" LIVEKIT_API_KEY "API$(_rand_hex 8)"; generated+=(LIVEKIT_API_KEY)
fi
if [[ "${ROTATE_SECRETS:-0}" == "1" ]] || is_weak_value LIVEKIT_API_SECRET "$(envval LIVEKIT_API_SECRET)"; then
  _env_set "$ENV_FILE" LIVEKIT_API_SECRET "$(_rand_hex 32)"; generated+=(LIVEKIT_API_SECRET)
fi
[[ "${#generated[@]}" -gt 0 ]] && echo "Generated in .env: ${generated[*]} (not printed)."

# Compose files: ours are replaced; a COMPOSE_FILE set by hand is left alone.
MEDIA_FILES="docker-compose.media.yml"
TURN_FILES="docker-compose.media.yml:docker-compose.media-turn443.yml"
want="$MEDIA_FILES"; [[ "$TURN443" == "1" ]] && want="$TURN_FILES"
cur="$(envval COMPOSE_FILE)"
if [[ -z "$cur" || "$cur" == "$MEDIA_FILES" || "$cur" == "$TURN_FILES" ]]; then
  _env_set "$ENV_FILE" COMPOSE_FILE "$want"
else
  echo "Note: COMPOSE_FILE in .env was set by hand ($cur); left as it is. It needs $want." >&2
fi

TURN_BLOCK=""
[[ "$TURN443" == "1" ]] && TURN_BLOCK="$(lk_turn_block "$TURN_DOMAIN")"
IPS_BLOCK="$(lk_ips_block)"

umask 077
TMP="$(mktemp "$OUT.XXXXXX")"
# Values go through the environment, not argv, so they never show up in `ps`.
LK_KEY="$(envval LIVEKIT_API_KEY)" LK_SECRET="$(envval LIVEKIT_API_SECRET)" \
LK_NODE_IP_LINE="  node_ip: ${PUBLIC_IP}" LK_IPS_BLOCK="$IPS_BLOCK" LK_TURN_BLOCK="$TURN_BLOCK" LK_WEB_DOMAIN="$WEB_DOMAIN" \
  awk '
    BEGIN { print "# GENERATED by scripts/configure-media-node.sh from .env. Contains this node'"'"'s"; print "# LiveKit API secret. Gitignored: never commit this file."; header = 1 }
    header && /^#/ { next }
    { header = 0 }
    /^__NODE_IP_LINE__$/ { print ENVIRON["LK_NODE_IP_LINE"]; next }
    /^__IPS_BLOCK__$/ { if (ENVIRON["LK_IPS_BLOCK"] != "") print ENVIRON["LK_IPS_BLOCK"]; next }
    /^__TURN_BLOCK__$/ { if (ENVIRON["LK_TURN_BLOCK"] != "") print ENVIRON["LK_TURN_BLOCK"]; next }
    /^# TURN over TLS on 443 for this node/ { if (ENVIRON["LK_TURN_BLOCK"] == "") next }
    {
      gsub(/__LIVEKIT_API_KEY__/, ENVIRON["LK_KEY"])
      gsub(/__LIVEKIT_API_SECRET__/, ENVIRON["LK_SECRET"])
      gsub(/__WEB_DOMAIN__/, ENVIRON["LK_WEB_DOMAIN"])
      print
    }
  ' "$TEMPLATE" > "$TMP"
if grep -q '__[A-Z_]*__' "$TMP"; then
  rm -f "$TMP"
  echo "Template placeholder left unfilled in $TEMPLATE" >&2
  exit 1
fi
# LiveKit runs as a non-root user in its container and must be able to read it.
chmod 644 "$TMP"
mv "$TMP" "$OUT"

if [[ "$TURN443" == "1" ]]; then
  TMP="$(mktemp "$CADDY_TURN.XXXXXX")"
  cat > "$TMP" <<EOF
# GENERATED by scripts/configure-media-node.sh (TURN443=1). Used instead of
# infra/Caddyfile.media by docker-compose.media-turn443.yml. Do not edit by hand.
# Firewall: open 80/tcp, 443/tcp, 7881/tcp, 3478/udp, 50000–60000/udp
# (keep 5349/tcp closed: Caddy reaches LiveKit's TURN on loopback).
{
$(lk_layer4_global "$TURN_DOMAIN")
}

# HTTP → HTTPS (automatic redirects are off while layer4 owns :443).
http://${MEDIA_DOMAIN}, http://${TURN_DOMAIN} {
	redir https://{host}{uri} permanent
}

# wss://${MEDIA_DOMAIN} → LiveKit signalling on 7880.
${MEDIA_DOMAIN} {
	encode zstd gzip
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
}

# Certificate for TURN over TLS (used by layer4 on :443). No web content.
${TURN_DOMAIN} {
	respond "TURN only" 404
}
EOF
  chmod 644 "$TMP"
  mv "$TMP" "$CADDY_TURN"
  if command -v getent >/dev/null 2>&1; then
    turn_ip="$(getent ahostsv4 "$TURN_DOMAIN" 2>/dev/null | awk '{print $1; exit}' || true)"
    if [[ -z "$turn_ip" ]]; then
      echo "Warning: ${TURN_DOMAIN} does not resolve yet. Add DNS ${TURN_DOMAIN} → ${PUBLIC_IP} before starting." >&2
    elif [[ "$turn_ip" != "$PUBLIC_IP" ]]; then
      echo "Warning: ${TURN_DOMAIN} resolves to ${turn_ip}, expected ${PUBLIC_IP}." >&2
    fi
  fi
else
  rm -f "$CADDY_TURN"
fi

cat <<EOF
Wrote infra/livekit-media.yaml (untracked; node_ip=${PUBLIC_IP}; webhook → https://${WEB_DOMAIN}${TURN_BLOCK:+; TURN/TLS on 443 for ${TURN_DOMAIN}}).

DNS (A records):
  ${MEDIA_DOMAIN}  → ${PUBLIC_IP}
EOF
[[ "$TURN443" == "1" ]] && echo "  ${TURN_DOMAIN}  → ${PUBLIC_IP}"
cat <<EOF
Firewall (host and cloud security group): 80/tcp, 443/tcp, 7881/tcp, 50000–60000/udp$( [[ "$TURN443" == "1" ]] && echo ", 3478/udp; keep 5349/tcp closed" )

Start:   docker compose up --build -d
EOF
[[ "$TURN443" == "1" ]] && echo "Check:   MEDIA=1 ./scripts/check-turn443.sh"
cat <<EOF

On the MAIN server, add this node to LIVEKIT_SERVERS in .env and restart web.
Copy the key and secret from this node's .env (sudo grep LIVEKIT_API_ .env);
they are not printed here:
  {"id":"${MEDIA_ID}","url":"wss://${MEDIA_DOMAIN}","httpUrl":"https://${MEDIA_DOMAIN}","apiKey":"<LIVEKIT_API_KEY>","apiSecret":"<LIVEKIT_API_SECRET>","capacity":${MEDIA_CAPACITY}}
EOF
