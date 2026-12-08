# TURN over TLS on port 443

**Why.** Some teachers and students connect from school, office or hotel Wi-Fi that only allows web traffic (TCP 443). On those networks:
- sign-in works and the class page opens;
- audio and video never arrive, because WebRTC's UDP 50000–60000 and TCP 7881 are blocked.

A TURN relay on **port 443 with TLS** looks like ordinary HTTPS to such a firewall, so the class works there too. It is a little slower (TCP, one extra hop), so browsers use it only when nothing direct works.

**Status (Dec 8).** The config and scripts are ready on the branch. The server change needs a separate OK before it is deployed: it changes how Caddy owns port 443.

## How it works

```
browser ──TLS :443──► Caddy (layer4 plugin)
                        │  SNI = TURN_DOMAIN ──► terminate TLS ──► LiveKit TURN 127.0.0.1:5349 (plain TURN/TCP)
                        └─ any other name ─────► Caddy HTTPS sites 127.0.0.1:8443 (web app, wss LiveKit)
                                                  real client IP passed with the PROXY protocol
```

- **Port 443:** stock Caddy cannot share 443 with another service. The overlay builds Caddy with the [caddy-l4](https://github.com/mholt/caddy-l4) plugin.
  - The plugin reads the hostname from the TLS hello. Connections for the TURN hostname go to LiveKit; everything else goes to the normal sites, unchanged.
  - The pinned versions are Caddy v2.11.9 and caddy-l4 v0.1.3 (`infra/caddy-l4/Dockerfile`).
- **LiveKit settings:** LiveKit runs its embedded TURN with `external_tls: true`, which has two effects:
  - it advertises `turns:<TURN_DOMAIN>:443?transport=tcp` to browsers;
  - it expects TLS to be terminated in front of it. Caddy holds and renews that certificate, so LiveKit needs no certificate files and no restart on renewal.
- **TURN over UDP:** TURN over UDP on 3478 is also offered. It helps networks that allow UDP but block the 50000–60000 range.
- **Real client IP:** the web app still sees each person's real IP address, which the login rate limit needs.
  - The layer4 route to the HTTPS sites adds a PROXY protocol header.
  - The HTTPS server accepts that header only from 127.0.0.1.
- **HTTP to HTTPS redirects:** the HTTPS sites listen on 8443 internally. Automatic redirects would point at `:8443`, so they are switched off and an explicit `http://` block redirects to `https://{host}{uri}`.

## Tested (local copy, 2026-12-08)

The setup was tested with a Caddy built from the pinned versions, LiveKit v1.13.9 with the generated `turn:` block, and the real classroom app:
- Teacher and student browsers were forced to use **only** `turns:` servers (`iceTransportPolicy: relay`).
- Both connected through the TURN/TLS relay on 443 (`relayProtocol: tls`), and the student heard the teacher.
- The web app loaded through the same 443, and HTTP redirected to `https://host/...` with no port.
- A request from a non-loopback address reached the app with that address in `X-Forwarded-For`.
- `configure-domain-tls.sh` without `TURN443` produces the same Caddyfile as before. With `TURN443=1`, its Caddyfile is valid for the layer4 Caddy.
- The Docker image itself was not built in the test sandbox (no Docker daemon). Its build is the same `xcaddy build` that was tested.

## Turning it on (needs OK; production server)

1. **DNS:** add `turn.<DOMAIN>` (or your own `TURN_DOMAIN`) A/AAAA → the server's public IP. For sslip.io: `turn.<ip-with-dashes>.sslip.io` works as is.
2. **Firewall:**
   - Keep 80/tcp and 443/tcp open (already open).
   - Open **3478/udp**.
   - Keep **5349/tcp closed** to the internet: Caddy reaches it on loopback.
3. **Generate the config:**
   ```bash
   TURN443=1 DOMAIN=class.example.com PUBLIC_IP=203.0.113.10 ./scripts/configure-domain-tls.sh
   ```
   This writes `TURN443=1` and `TURN_DOMAIN` to `.env`, the layer4 Caddyfile, and the `turn:` block in `infra/livekit.yaml`. Re-running without `TURN443` keeps it on. `TURN443=0` turns it off.
4. **Start** (builds the Caddy image once, ~1–2 min). Caddy and LiveKit restart, so do this outside class hours: running classes reconnect by themselves within a few seconds.
   ```bash
   docker compose -f docker-compose.yml -f docker-compose.turn443.yml --profile tls up --build -d
   ```
5. **Check:**
   - `https://DOMAIN/api/health` → 200.
   - `curl -sI http://DOMAIN` → `Location: https://DOMAIN/`.
   - `openssl s_client -connect DOMAIN:443 -servername turn.DOMAIN` shows a Let's Encrypt certificate for `turn.DOMAIN`.
   - Then join a class from a network or phone hotspot that blocks UDP. Or, in Chrome, open `chrome://webrtc-internals`: the selected candidate pair shows `relay` and `tls` when the relay is in use.

## Turning it off

```bash
TURN443=0 DOMAIN=… PUBLIC_IP=… ./scripts/configure-domain-tls.sh
docker compose --profile tls up -d --force-recreate caddy livekit
```

## Separate media servers

`docker-compose.media.yml` nodes are not wired by the scripts yet. The same approach applies there:
- the layer4 Caddy, a `TURN_DOMAIN` for that node, and the `turn:` block in its `livekit-media.yaml`;
- each node advertises its own TURN hostname.

## Cost and load

- A relayed participant's media passes through the server twice (in and out of TURN). Only people on blocking networks use it.
- LiveKit caps relay allocations per user (`per_user_relay_allocation_limit`, default 12), and its relay ports (30000–40000) are only used inside the server, so they need no firewall change.
- The admin's drop log (Live view) shows "Weak or blocked network" for teachers who keep failing. Those are the ones this fixes.
