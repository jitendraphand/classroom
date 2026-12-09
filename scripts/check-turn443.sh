#!/usr/bin/env bash
# Check TURN over TLS on port 443 after it is switched on (docs/TURN-443.md).
# Read-only: changes nothing. Run on the server (main or media node) from the
# repository folder, after `docker compose ... up`:
#
#   ./scripts/check-turn443.sh            # main server (reads .env)
#   MEDIA=1 ./scripts/check-turn443.sh    # media node (reads .env, MEDIA_DOMAIN)
#
# What it checks:
#   1. .env, the compose overlay and the generated LiveKit config agree;
#   2. DNS of the TURN hostname points at PUBLIC_IP;
#   3. port 443 with the TURN hostname serves a valid certificate for it;
#   4. a STUN Binding request sent over TLS on 443 gets a STUN answer, so the
#      relay itself (LiveKit TURN behind Caddy) is reached, not the website;
#   5. TURN over UDP on 3478 answers (needs python3);
#   6. the website and LiveKit signalling still work through the same 443;
#   7. reminders for what can only be checked from outside (5349 closed).
# Exit code 0 when every check passed, 1 otherwise.
#
# For tests: CONNECT_IP (default PUBLIC_IP) and CAFILE (extra CA) and
# SKIP_DNS=1 / SKIP_DOCKER=1 / SKIP_WEB=1.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ENV_FILE="${ENV_FILE:-$ROOT/.env}"
fails=0
pass() { echo "PASS  $*"; }
fail() { echo "FAIL  $*"; fails=$((fails + 1)); }
skip() { echo "SKIP  $*"; }
envget() { grep -E "^$1=" "$ENV_FILE" 2>/dev/null | tail -1 | cut -d= -f2- | tr -d '"'; }

[[ -f "$ENV_FILE" ]] || { echo "No $ENV_FILE: run the configure script first." >&2; exit 1; }
MEDIA="${MEDIA:-0}"
TURN443="$(envget TURN443)"
TURN_DOMAIN="$(envget TURN_DOMAIN)"
PUBLIC_IP="${PUBLIC_IP:-$(envget PUBLIC_IP)}"
if [[ "$MEDIA" == "1" ]]; then
  SITE="$(envget MEDIA_DOMAIN)"
  LK_HOST="$SITE"
  LK_YAML="$ROOT/infra/livekit-media.yaml"
  OVERLAY="docker-compose.media-turn443.yml"
  CADDY_SVC="caddy-media"
else
  SITE="$(envget DOMAIN)"
  LK_HOST="$(envget NEXT_PUBLIC_LIVEKIT_URL)"
  LK_HOST="${LK_HOST#wss://}"
  LK_YAML="$ROOT/infra/livekit.yaml"
  OVERLAY="docker-compose.turn443.yml"
  CADDY_SVC="caddy"
fi
CONNECT_IP="${CONNECT_IP:-$PUBLIC_IP}"
CA_ARGS=()
CURL_CA=()
if [[ -n "${CAFILE:-}" ]]; then
  CA_ARGS=(-CAfile "$CAFILE")
  CURL_CA=(--cacert "$CAFILE")
fi

echo "TURN over TLS on 443: ${TURN_DOMAIN:-?} (server ${PUBLIC_IP:-?})"

# 1. Configuration agrees
if [[ "$TURN443" == "1" && -n "$TURN_DOMAIN" ]]; then pass ".env: TURN443=1, TURN_DOMAIN=$TURN_DOMAIN"; else fail ".env: TURN443=1 and TURN_DOMAIN are needed (run the configure script with TURN443=1)"; fi
if [[ "$(envget COMPOSE_FILE)" == *"$OVERLAY"* ]]; then pass ".env: COMPOSE_FILE includes $OVERLAY"; else fail ".env: COMPOSE_FILE must include $OVERLAY (re-run the configure script)"; fi
if [[ -f "$LK_YAML" ]] && grep -q '^turn:' "$LK_YAML" && grep -q "domain: ${TURN_DOMAIN}\$" "$LK_YAML" && grep -q 'external_tls: true' "$LK_YAML"; then
  pass "$(basename "$LK_YAML"): turn block for $TURN_DOMAIN with external_tls"
else
  fail "$(basename "$LK_YAML"): no turn block for $TURN_DOMAIN (re-run the configure script, then restart LiveKit)"
fi
if [[ "${SKIP_DOCKER:-0}" == "1" ]]; then
  skip "docker checks (SKIP_DOCKER=1)"
elif ! command -v docker >/dev/null 2>&1; then
  skip "docker not found"
elif (cd "$ROOT" && docker compose exec -T "$CADDY_SVC" caddy list-modules 2>/dev/null | grep -q '^layer4.handlers.proxy$'); then
  pass "running $CADDY_SVC has the layer4 plugin"
else
  fail "running $CADDY_SVC has no layer4 plugin (start with the overlay: docker compose up --build -d)"
fi

# 2. DNS
if [[ "${SKIP_DNS:-0}" == "1" ]]; then
  skip "DNS (SKIP_DNS=1)"
else
  ip="$(getent ahostsv4 "$TURN_DOMAIN" 2>/dev/null | awk '{print $1; exit}')"
  if [[ "$ip" == "$PUBLIC_IP" ]]; then pass "DNS: $TURN_DOMAIN → $ip"; else fail "DNS: $TURN_DOMAIN → ${ip:-nothing}, expected $PUBLIC_IP"; fi
fi

# 3. Certificate for the TURN hostname on 443
cert_out="$(echo | timeout 10 openssl s_client -connect "${CONNECT_IP}:443" -servername "$TURN_DOMAIN" -verify_hostname "$TURN_DOMAIN" "${CA_ARGS[@]}" 2>&1 </dev/null)"
if grep -q 'Verify return code: 0 (ok)' <<<"$cert_out"; then
  pass "TLS: valid certificate for $TURN_DOMAIN on 443"
else
  fail "TLS: no valid certificate for $TURN_DOMAIN on 443 ($(grep -m1 'Verify return code' <<<"$cert_out" || echo 'no TLS answer'))"
fi

# 4. STUN Binding over TLS on 443 (RFC 5389; TURN servers answer it)
stun_req() { printf '\x00\x01\x00\x00\x21\x12\xa4\x42'; head -c 12 /dev/urandom; }
answer="$( { stun_req; sleep 2; } | timeout 8 openssl s_client -quiet -connect "${CONNECT_IP}:443" -servername "$TURN_DOMAIN" "${CA_ARGS[@]}" 2>/dev/null | head -c 8 | od -An -tx1 | tr -d ' \n')"
if [[ "$answer" == 0101????2112a442 ]]; then
  pass "relay: STUN over TLS on 443 answered by LiveKit TURN"
else
  fail "relay: no STUN answer over TLS on 443 (got '${answer:-nothing}'; is LiveKit TURN on 127.0.0.1:5349 and Caddy routing $TURN_DOMAIN there?)"
fi

# 5. TURN over UDP on 3478
if command -v python3 >/dev/null 2>&1; then
  if python3 - "$CONNECT_IP" <<'PY'
import os, socket, sys
s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.settimeout(3)
s.sendto(b'\x00\x01\x00\x00\x21\x12\xa4\x42' + os.urandom(12), (sys.argv[1], 3478))
try:
    d, _ = s.recvfrom(2048)
    sys.exit(0 if d[:2] == b'\x01\x01' else 1)
except Exception:
    sys.exit(1)
PY
  then pass "relay: TURN over UDP 3478 answers"; else fail "relay: no answer on UDP 3478 (firewall must allow 3478/udp)"; fi
else
  skip "UDP 3478 (python3 not found)"
fi

# 6. Website and LiveKit signalling still on 443
if [[ "${SKIP_WEB:-0}" == "1" ]]; then
  skip "website checks (SKIP_WEB=1)"
else
  if [[ "$MEDIA" != "1" ]]; then
    code="$(curl -s -o /dev/null -w '%{http_code}' "${CURL_CA[@]}" --resolve "${SITE}:443:${CONNECT_IP}" "https://${SITE}/api/health")"
    if [[ "$code" == "200" ]]; then pass "web: https://${SITE}/api/health → 200"; else fail "web: https://${SITE}/api/health → $code"; fi
    loc="$(curl -sI --resolve "${SITE}:80:${CONNECT_IP}" "http://${SITE}/" | tr -d '\r' | awk 'tolower($1)=="location:"{print $2}')"
    if [[ "$loc" == "https://${SITE}/" ]]; then pass "web: http redirects to https://${SITE}/"; else fail "web: http redirect is '${loc:-none}', expected https://${SITE}/"; fi
  fi
  lk="$(curl -s "${CURL_CA[@]}" --resolve "${LK_HOST}:443:${CONNECT_IP}" "https://${LK_HOST}/")"
  if [[ "$lk" == "OK" ]]; then pass "LiveKit signalling: https://${LK_HOST}/ → OK"; else fail "LiveKit signalling: https://${LK_HOST}/ → '${lk:0:40}'"; fi
fi

# 7. What only an outside check can prove
if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -qE '^5349(/tcp)?\s+ALLOW'; then
  fail "firewall: ufw allows 5349/tcp; close it (Caddy reaches LiveKit's TURN on loopback)"
fi
echo
echo "From another computer, check port 5349 is closed to the internet:"
echo "  nc -zv -w 3 ${PUBLIC_IP} 5349     # must fail (timeout or refused)"
echo "And the cloud firewall / security group allows 443/tcp and 3478/udp."
echo
if (( fails )); then echo "$fails check(s) failed."; exit 1; fi
echo "All checks passed."
