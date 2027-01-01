# Deploy on a VPS with a public IP (no domain)

Goal: serve the app at `http://PUBLIC_IP:3000` and LiveKit at `ws://PUBLIC_IP:7880` so teachers/students can join from the internet without a DNS name.

## Why host networking

This stack uses Docker **`network_mode: host`** on a **single Linux VM**. That is intentional for WebRTC:

- LiveKit binds UDP `50000–60000` and TCP `7880`/`7881` directly on the host NICs.
- Published-port bridge NAT often breaks UDP ICE on small VPS images; host mode avoids that.
- Postgres/Redis stay reachable on `127.0.0.1` inside the VM. **Do not open 5432/6379** on the cloud firewall.

If you later put a reverse proxy / TLS terminator on the same VM, keep LiveKit on host ports (or a dedicated host NIC) and only proxy the Next.js HTTP port.

## Prerequisites

- Ubuntu/Debian-style VM with Docker Engine + Compose plugin
- A public IPv4 (example below: `203.0.113.10`)
- Outbound UDP allowed (LiveKit may use STUN to discover the external IP)

## 1. Firewall

Open **inbound**:

| Port | Proto | Purpose |
|------|-------|---------|
| 3000 | TCP | Next.js web UI + API |
| 7880 | TCP | LiveKit signaling (WebSocket) |
| 7881 | TCP | LiveKit RTC over TCP fallback |
| 50000–60000 | UDP | LiveKit WebRTC media |

Keep closed to the public internet: **5432** (Postgres), **6379** (Redis), **22** only from your admin IPs.

Example (ufw):

```bash
sudo ufw allow 3000/tcp
sudo ufw allow 7880/tcp
sudo ufw allow 7881/tcp
sudo ufw allow 50000:60000/udp
sudo ufw enable
sudo ufw status
```

Cloud security groups (AWS/GCP/Azure): mirror the same rules.

## 2. Clone and configure

```bash
git clone https://github.com/jitendraphand/classroom.git
cd classroom

cp -n .env.example .env

# Replace with your real public IP
PUBLIC_IP=203.0.113.10 ./scripts/configure-public-ip.sh
```

That sets:

- `APP_URL` / `NEXT_PUBLIC_APP_URL` → `http://PUBLIC_IP:3000`
- `NEXT_PUBLIC_LIVEKIT_URL` → `ws://PUBLIC_IP:7880`
- `LIVEKIT_USE_EXTERNAL_IP=true`
- `LIVEKIT_NODE_IP=PUBLIC_IP` (pins ICE advertise address)
- `COOKIE_SECURE=false` (required for HTTP on a bare IP)
- Server-side `LIVEKIT_*` / DB / Redis remain on `127.0.0.1`

Secrets (`LIVEKIT_API_KEY`/`LIVEKIT_API_SECRET`, `NEXTAUTH_SECRET`,
`POSTGRES_PASSWORD` + `DATABASE_URL`) are generated into `.env` automatically by
the configure scripts and by `sync-livekit-keys.sh` whenever they are missing,
placeholders or known-leaked values. They are never printed and never written
to a tracked file.

Then sync LiveKit config (writes the gitignored `infra/livekit.yaml`), set the
school admin's email, create the admin and start:

```bash
./scripts/sync-livekit-keys.sh
echo 'ADMIN_EMAIL=principal@your-school.org' >> .env   # the ONE admin account
./scripts/create-admin.sh        # creates the admin (no-op if one exists)
docker compose up --build -d
sudo cat secrets/admin-initial-password   # generated password, root/container-only
```

### School admin bootstrap

- There is exactly one admin. It is created from `ADMIN_EMAIL` the first time
  either `./scripts/create-admin.sh` runs or the web container boots with no
  admin in the database. If an admin already exists nothing happens, so
  redeploys never reset it.
- The password is generated (20 random characters) and written to
  `./secrets/admin-initial-password` (directory mode 700 owned by the container
  user uid 1001, file mode 600; `secrets/` is gitignored). `create-admin.sh`
  prepares that directory. If the container cannot write it (for example
  `docker compose up` created `./secrets` as root before you ran the script),
  the password is printed **once** to `docker compose logs web` instead.
- Sign in at `/login` with it: you are forced to choose a new password at
  once, so a copy left in the file or the logs stops working. Delete the file
  afterwards (`sudo rm secrets/admin-initial-password`).
- Lost admin password: `./scripts/create-admin.sh --reset-password` generates a
  new one (same file / console rules), ends every admin session and forces a
  change at next sign-in.
- Teachers no longer self-register: the admin creates them at `/admin`
  (name, email, assigned grades/divisions) and hands over the temporary
  password shown once; the teacher must change it at first sign-in.

### School app join links

Students join only through signed links from the school app
(see [SCHOOL_APP_INTEGRATION.md](SCHOOL_APP_INTEGRATION.md)). On the server:

```bash
# public key from the school app's developers (never their private key)
sudo cp school-app-public.pem secrets/ && sudo chown 1001 secrets/school-app-public.pem
cat >> .env <<'ENV'
SCHOOL_APP_JWT_ISSUER=https://app.your-school.org
SCHOOL_APP_JWT_PUBLIC_KEY_FILE=/app/secrets/school-app-public.pem
APP_TIMEZONE=Asia/Kolkata
LATE_GRACE_MINUTES=5
ALLOW_MANUAL_STUDENT_JOIN=false
ENV
docker compose up -d web   # recreate to pick up .env
```

Use `SCHOOL_APP_JWT_SECRET` (HS256) only if the school app cannot use a key
pair; it is ignored once a public key is set. The server clock must be right
(NTP): tokens live at most 120 s. Redis must be up: each token id is recorded
there to make links single-use. Optional: Admin → Students → import the roster
CSV so absentees are counted from day one.

## 3. Verify

From your laptop (not only on the VM):

```bash
curl -s http://PUBLIC_IP:3000/api/health
# expect: "status":"healthy"

# LiveKit HTTP health (signaling port)
curl -sI http://PUBLIC_IP:7880 | head -1
```

Browser:

1. Sign in at `http://PUBLIC_IP:3000/login` as the admin → **Teachers** → add a teacher
2. Sign in as that teacher (temporary password, then set a new one) → start a class → join link should be `http://PUBLIC_IP:3000/join/CODE` (not localhost)
3. Second browser/device on another network → open a signed school-app link
   (or a test link from `apps/web/scripts/make-join-link.mjs`; the plain code
   link only works with `ALLOW_MANUAL_STUDENT_JOIN=true`)
4. Join as a student (enters directly, no Admit) → video/audio should connect (LiveKit URL in network tab: `ws://PUBLIC_IP:7880`)

## 4. How URLs are resolved

| Concern | Behavior |
|---------|----------|
| Share / create-room join links | Prefer request `Origin` / `Host` when non-loopback; else `APP_URL` |
| Teacher lobby “Copy link” | Uses `window.location.origin` in the browser |
| LiveKit URL in tokens | Prefer non-loopback `NEXT_PUBLIC_LIVEKIT_URL`; else derive `ws(s)://<request-host>:7880` |
| Auth cookies | `Secure` only when `COOKIE_SECURE=true` or `APP_URL` is `https://` — **HTTP public IP → Secure=false, SameSite=Lax** |

Always set env to the public IP so rebuilds and server-side defaults stay correct even without a Host header (health checks, scripts).

## 5. TLS / WSS later (optional)

Browsers allow `ws://` on `http://` IP pages. **Let's Encrypt needs a domain** (A/AAAA → this VM); it will not issue certificates for a bare public IP.

For production HTTPS/WSS with **Caddy + Let's Encrypt**, see **[DEPLOY-CADDY.md](DEPLOY-CADDY.md)**:

```bash
DOMAIN=class.example.com PUBLIC_IP=203.0.113.10 ACME_EMAIL=admin@example.com \
  ./scripts/configure-domain-tls.sh
./scripts/sync-livekit-keys.sh
docker compose --profile tls up --build -d
```

That proxies Next.js and LiveKit **signaling** (WSS) through Caddy; WebRTC media UDP/TCP stays direct to LiveKit. Camera permissions and Secure cookies work reliably on HTTPS.

Without a trusted cert, getUserMedia / Secure cookies may still be limited on some browsers.

## 6. TURN (optional, restrictive networks)

If some people connect (the class page opens) but never get audio or video, their network blocks WebRTC. LiveKit's built-in TURN on port 443 fixes that; it needs HTTPS through Caddy (a domain or sslip.io, not this bare-IP setup). Steps: [TURN-443.md](TURN-443.md). Not needed for typical home and office networks when `use_external_ip` / `node_ip` are set and UDP `50000–60000` is open.

## 7. Stop / wipe

```bash
docker compose down
# wipe DB/redis volumes:
docker compose down -v
```

## Checklist

- [ ] `PUBLIC_IP` set via `configure-public-ip.sh`
- [ ] Firewall: 3000/tcp, 7880/tcp, 7881/tcp, 50000–60000/udp
- [ ] 5432/6379 **not** public
- [ ] `./scripts/sync-livekit-keys.sh` after every LiveKit secret or IP change
- [ ] `sudo ./scripts/configure-log-retention.sh` once per server, then `docker compose up -d --force-recreate` (server logs kept 5 days, at most 2 GB)
- [ ] `infra/livekit.yaml` shows `use_external_ip: true` (and `node_ip` if set)
- [ ] `infra/livekit.yaml` has `rtc.ips.excludes` with `172.17.0.0/16` (Docker's bridge is never offered to browsers; `LIVEKIT_EXCLUDE_IPS` to change)
- [ ] External `curl http://PUBLIC_IP:3000/api/health` healthy
- [ ] Join links show the public IP, not localhost
- [ ] Optional, TURN on 443: DNS for `TURN_DOMAIN`, 3478/udp open, 5349/tcp closed, `./scripts/check-turn443.sh` all PASS ([TURN-443.md](TURN-443.md))


## Upgrading an existing server (2027-01: log review fixes)

Do this **outside class hours**: LiveKit restarts, so anyone in a class drops
and has to rejoin.

| Change | Server step |
|---|---|
| LiveKit accepts signalling messages up to 8 MiB (was 2 MiB), so a quick reconnect of a big session is no longer refused | Add the setting to `infra/livekit.yaml` and recreate LiveKit (below) |

`infra/livekit.yaml` is generated and not in git, so pulling the code does
**not** change it. Save a copy, then check for a relay block added by hand:

```bash
cp -p infra/livekit.yaml ~/livekit.yaml.bak   # outside the repo; holds the API secret: delete it once all is well
grep -n '^turn:' infra/livekit.yaml; grep -n '^TURN443=' .env
```

- **There is a `turn:` block, and `.env` has no `TURN443=1`** (the school's
  server as of Dec 28): the block was added by hand. Do **not** run
  `sync-livekit-keys.sh` or any `configure-*-tls.sh`: they rewrite the file
  without it and the relay stops. Add the setting by hand instead, at the left
  margin (if a `limit:` block exists, add only the second line to it):
  ```yaml
  limit:
    signal_message_size_limit: 8388608
  ```
- **Otherwise:** `./scripts/sync-livekit-keys.sh` writes it from the template.
  Media nodes: `./scripts/configure-media-node.sh`.

Then recreate LiveKit only, and check:

```bash
docker compose --profile tls up -d --force-recreate --no-deps livekit
grep -A8 '^limit:' infra/livekit.yaml               # shows signal_message_size_limit: 8388608
docker compose logs --since 2m livekit | grep -i 'starting LiveKit server'
```

LiveKit refuses to start on a misspelt key, so a running container means the
setting was read. Rollback: `cp -p ~/livekit.yaml.bak infra/livekit.yaml` and recreate LiveKit again.

## Upgrading an existing server (2026-12-09: Parts A–J)

This release is the class-continuity work of Dec 8–9 (branch
`claude/hopeful-fermat-ghtct8`, Parts A–J in
[CURRENT_STATE.md](CURRENT_STATE.md)). Most of it is web code that arrives
with the rebuild. Three things need a step on the server; do them in the
order below, **outside class hours** (LiveKit restarts, so classes in
progress drop for a few seconds and rejoin on their own).

### What changes, and what each needs

| Part | Change | Server step |
|---|---|---|
| A–D, F, G, H | Admin teacher status, login fixes, staff talk, drop log, teacher fast recovery, student frozen view and banner, teacher slow-network step-down, whiteboard offline queue, student retry cap | None: rebuild only |
| E | TURN over TLS on port 443 | **Not part of this upgrade.** Optional, needs its own OK, a DNS name and 3478/udp. Do it afterwards: [TURN on 443](#turn-over-tls-on-port-443-optional-part-e) below |
| I | LiveKit no longer offers Docker's bridge address (172.17.0.1) to browsers | Regenerate `infra/livekit.yaml` and restart LiveKit (step 2). Media nodes: edit their config by hand (step 2b) |
| J1, J2 | Connection logs from class pages (kept 5 days), Settings → Connection logs for full admins | Database migration `20261209120000_client_log`, applied by the web container when it starts. New table only; nothing changed or deleted |
| J3 | Server logs kept 5 days, capped at 2 GB | Run `scripts/configure-log-retention.sh` as root once per server, then recreate the containers (steps 3–4) |

No new ports, no new containers, no Caddy change, no new `.env` values
required. Optional `.env` values: `LIVEKIT_EXCLUDE_IPS` (default
`172.17.0.0/16`), `CLIENT_LOG_RETENTION_DAYS` (default 5),
`LOG_RETENTION_DAYS` (default 5), `LOG_MAX_DISK` (default `2G`).
`LOG_MAX_SIZE` and `LOG_MAX_FILES` are no longer used; delete them from
`.env` if present.

**Disk:** the journal may use up to `LOG_MAX_DISK` (2 GB). Check
`df -h /` first; keep at least 3 GB free. The `ClientLog` table stays small
(roughly 50–150 events per person per class, deleted after 5 days).

### Steps (main server)

1. **Back up and pull.**
   ```bash
   cd classroom
   ./scripts/backup-db.sh
   git pull
   ```
2. **LiveKit config (Part I).** Regenerate the config (keys are kept, only
   the new `rtc.ips.excludes` block is added):
   ```bash
   ./scripts/sync-livekit-keys.sh
   grep -A3 'ips:' infra/livekit.yaml      # shows "- 172.17.0.0/16"
   ```
   Check the server's real network card is **not** in that range:
   `ip -4 addr` must show the public (or VPC) address outside 172.17.x.x.
   If the server's own address is in 172.17.0.0/16, set
   `LIVEKIT_EXCLUDE_IPS=none` in `.env` and run the script again.

   2b. **Media nodes only** (`docker-compose.media.yml`): their
   `infra/livekit-media.yaml` was copied by hand, so either add under `rtc:`:
   ```yaml
     ips:
       excludes:
         - 172.17.0.0/16
   ```
   or switch the node to `scripts/configure-media-node.sh`, which writes it
   (keep the node's current key: see "Existing media nodes" in
   [MULTI-SERVER.md](MULTI-SERVER.md)). Either way, `git pull` first: that
   update also adds `infra/livekit-media.yaml` to `.gitignore`.
3. **Server log retention (Part J3).** As root, once per server (main and
   each media node):
   ```bash
   sudo ./scripts/configure-log-retention.sh
   ```
   It writes `/etc/systemd/journald.conf.d/egurukul-retention.conf`
   (keep 5 days, rotate daily, at most 2 GB, persistent), restarts
   `systemd-journald` and deletes journal entries older than 5 days. This
   applies to the whole host journal, system logs included. Needs a
   systemd host (Ubuntu / Debian: yes).
4. **Rebuild and recreate.** Recreating moves every container to the
   journald log driver; their old json-file logs are removed with the old
   containers (save them first if you need them:
   `docker compose logs --no-color > old-logs.txt`).
   ```bash
   docker compose --profile tls up --build -d --force-recreate   # HTTPS servers
   # or, bare-IP servers:
   docker compose up --build -d --force-recreate
   ```
   Media node: `docker compose -f docker-compose.media.yml --profile media up -d --force-recreate`
   (after `configure-media-node.sh`, plain `docker compose up -d --force-recreate`).

### Checks after the upgrade

- `docker compose ps`: all services up. `docker compose logs web | tail`
  shows the migration `20261209120000_client_log` applied (or "No pending
  migrations" on a second start).
- Logs: `docker inspect -f '{{.HostConfig.LogConfig.Type}}' $(docker compose ps -q web)`
  prints `journald`; `docker compose logs --tail 5 web` still works;
  `journalctl --disk-usage` is under 2 GB.
- LiveKit: `docker compose logs livekit | grep -i error` is empty. In a
  class, Chrome's `chrome://webrtc-internals` shows no `172.17.0.1`
  candidate.
- Connection logs: join a class as teacher and as a student, then sign in as
  the **full** administrator → Settings → **Connection logs**, search the
  class code: both people are listed with a timeline. A sub-admin sees no
  Connection logs card.
- Teacher drop (optional, Part G): switch the teacher's Wi-Fi off for ~20 s
  during a class; students see "Your teacher's connection is weak.
  Reconnecting…" over the last frame, and the teacher's video returns a few
  seconds after the Wi-Fi does ([REGRESSION_GUARDS.md](REGRESSION_GUARDS.md)
  lists the full device checks).

### Rollback

- Code: check out the previous commit and run step 4 again. The
  `ClientLog` table can stay (unused); nothing else in the database changed.
- Logs back to the old setup: revert `docker-compose.yml` /
  `docker-compose.media.yml` to `driver: json-file` with `max-size` /
  `max-file`, recreate, and remove
  `/etc/systemd/journald.conf.d/egurukul-retention.conf` (then
  `sudo systemctl restart systemd-journald`).
- LiveKit: `LIVEKIT_EXCLUDE_IPS=none` in `.env`, `./scripts/sync-livekit-keys.sh`,
  `docker compose restart livekit`.

### TURN over TLS on port 443 (optional, Part E)

For teachers and students on Wi-Fi that allows only web traffic (sign-in
works, but no audio or video). Do it after the upgrade above, on a separate
day with its own OK. Full steps, checks and rollback:
[TURN-443.md](TURN-443.md). In short, on a server that already runs HTTPS
through Caddy:

1. DNS: `turn.<DOMAIN>` → the server IP (sslip.io: nothing to do).
2. Firewall, cloud and host: open **3478/udp**; keep **5349/tcp closed**.
3. `TURN443=1 DOMAIN=… PUBLIC_IP=… ./scripts/configure-domain-tls.sh`
   (same values as the first setup; sslip.io: `TURN443=1 PUBLIC_IP=… ./scripts/configure-sslip-tls.sh`).
4. `docker compose --profile tls up --build -d` (builds the layer4 Caddy once).
5. `./scripts/check-turn443.sh`: every line PASS.

After this, always use plain `docker compose …` commands: `.env` now has
`COMPOSE_FILE`, which adds the layer4 Caddy. With `-f docker-compose.yml`
the stock Caddy starts and the site goes down. Media nodes:
`TURN443=1 ./scripts/configure-media-node.sh` (TURN-443.md, "Separate media
servers").

### Android and Windows apps

They are on hold and unchanged. They keep working with this server: the new
endpoint (`/client-log`) and pulse topic (`t-pulse`) are optional for them
([PROTOCOL.md](PROTOCOL.md)). Their users get none of the new class-page
behaviour (retry cap, connection logs, frozen teacher view) until the apps
are updated.

## Upgrading an existing server (2026-12-06)

This release brings the admin mic in the live observe view (speak to the
class, or privately to the teacher), Word / PowerPoint / Excel import on the
whiteboard, the Today tab by campus, sortable admin lists, the timetable week
grid and one-day swaps.

- Database migrations (applied by the web container when it starts; new
  columns only, nothing changed or deleted): `20261206100000_override_swap_group`
  and `20261206120000_admin_speak_in_class`. Sub-admins get the new
  **Speak in class** privilege switched off; turn it on in System Control →
  Admins for those who should talk in classes.
- **New container `office-convert`** (Word / PowerPoint / Excel → PDF for the
  whiteboard). It runs LibreOffice with **no network** (`network_mode: none`),
  a read-only filesystem, an unprivileged user, no capabilities, macros
  disabled, a 90-second time limit, one file at a time, and a 1 GB memory cap
  (`OFFICE_MEM_LIMIT` in `.env`). It shares only the `office-jobs` volume
  with the web container. See `apps/office-convert/README.md`.
  - **Disk:** the new image is about **775 MB** (LibreOffice and fonts, including
    Indian scripts).
    The web image is unchanged. Check free space first (`df -h /`); you
    need at least 2 GB free for the build.
  - **Memory:** idle it uses almost nothing; a conversion takes up to about
    300–600 MB for a few seconds.
  - Without this container (for example, if you do not rebuild), Office
    import answers "not set up on this server"; pictures and PDFs keep working.
- Caddy (HTTPS servers): Office files may be up to 40 MB, so
  `/whiteboard/office` joins the 41 MB upload rule. Re-run
  `DOMAIN=… PUBLIC_IP=… ./scripts/configure-domain-tls.sh`, or in
  `infra/Caddyfile` change both patterns to
  `(chat-file|whiteboard/pdf|whiteboard/office)`, then
  `docker compose --profile tls restart caddy`.

```bash
cd classroom
git pull
docker compose --profile tls up --build -d   # HTTPS servers
# or, bare-IP servers:
docker compose up --build -d
```

Checks after the upgrade:
- `docker compose ps office-convert` shows it running, and
  `docker compose logs office-convert` ends with `office-convert: ready`.
- `docker compose exec office-convert sh -c 'getent hosts example.com || echo no network'`
  prints `no network`.
- In a class, open the whiteboard, tap Insert and pick a .docx or .pptx: the
  pages go down the board within a few seconds, and students see them.
- Observe a live class as an admin: **Speak to class** and **Talk privately
  with teacher** appear next to Audio.

YouTube "watch together" (same day) needs no server change: each student's
device streams the video straight from YouTube (www.youtube.com and
www.youtube-nocookie.com must be reachable on the school and home networks).
Check: in a class, tap **YouTube**, paste a video link; students see it and
it pauses, jumps and plays when the teacher does.

## Upgrading an existing server (2026-12-04)

This release brings ask-to-unmute from the roster, live text typing on the
whiteboard, the share toolbar fixes, server-side PDF import (for iPads),
"Change code" for campuses, grades and divisions, and the audio upgrade
(teacher voice at 48 kbps, mic and speaker choice, headsets followed,
"connecting" until the mic really sends).

- One database migration, `20261204100000_code_aliases` (new columns and a
  new log table only; nothing changed or deleted). The web container applies
  it by itself when it starts.
- The web image now includes `poppler-utils` (PDF pages are rendered on the
  server when a browser cannot open the PDF), so the image **must be
  rebuilt** (`--build` below). No LiveKit change.
- Caddy (HTTPS servers): PDFs sent to the server may be up to 40 MB, so the
  upload limit for `/whiteboard/pdf` goes up to 41 MB (it shares the chat-file
  rule). Re-run the script you used to set up the domain
  (`DOMAIN=… PUBLIC_IP=… ./scripts/configure-domain-tls.sh`), or in
  `infra/Caddyfile` change both `chat-file` patterns to
  `(chat-file|whiteboard/pdf)` and `max_size 21MB` to `max_size 41MB`, then
  `docker compose --profile tls restart caddy`. Without it, PDFs over 8 MB that
  a device cannot open itself are refused.

```bash
cd classroom
git pull
docker compose --profile tls up --build -d   # HTTPS servers
# or, bare-IP servers:
docker compose up --build -d
```

Checks after the upgrade:
- `docker compose exec web pdftoppm -v` prints a version (PDF fallback ready).
- Admin → Campuses, grades & divisions shows **Change code** on each campus
  and grade and ⇄ on each division. Preview first: it shows exactly what will
  move; nothing changes until you confirm. Old codes keep working in
  school-app links ("was …" shows them).
- In a class, open the small arrow next to the mic: Microphone / Speaker
  choices and a "Sending well: unmute … ms" line appear once the mic is on.

Notes:
- Rebuild during a quiet time, as before.
- The Windows and Android apps keep working unchanged with this server.

## Upgrading an existing server (2026-12-03)

This release brings the e-Gurukul name and logo, Pause for the whiteboard,
clearer spotlight markers, substitution merges, divisions per campus and the
"open your timetabled class instead?" question. It has two small database
migrations (new columns only, nothing changed or deleted); the web container
applies them by itself when it starts. There is no LiveKit or Caddy change.

```bash
cd classroom
git checkout infra/Caddyfile   # HTTPS servers only (see the 2026-12-02 notes)
git pull
docker compose --profile tls up --build -d   # HTTPS servers
# or, bare-IP servers:
docker compose up --build -d
```

After the upgrade (admin):
- **Grades & divisions:** every division starts with no campus, shown as
  "campus?" with a count at the top of the page, and still appears on every
  campus. Press the pin (📍) on each division and tick the campuses that have
  it. From then on that campus's lists show only its own divisions.
- **Substitution merges:** when a substitute already teaches the same grade
  at that time, saving the one-off change offers *Merge into their class*.
  Removing the change later separates the classes again.

Notes:
- Rebuild during a quiet time, as before.
- The Windows and Android apps keep working unchanged with this server.
- Check: sign in (the e-Gurukul logo shows), open Admin → Grades & divisions
  and see the "campus?" markers.

## Upgrading an existing server (2026-12-02)

This release brings mic rules, up to 4 spotlights, file sharing in chat, the
share-window panels and sharper teacher video. There is no database
migration and no LiveKit config change. Only the web app and, on HTTPS
servers, the Caddy config change.

```bash
cd classroom
# HTTPS servers only: configure-domain-tls.sh edited infra/Caddyfile, so
# git pull may refuse to overwrite it. Drop the local copy first; the
# script below writes it again.
git checkout infra/Caddyfile
git pull
```

HTTPS servers (domain or sslip.io): write the Caddyfile again, so chat
uploads up to 20 MB are accepted (21 MB cap on the chat-file route, 8 MB
everywhere else). Use the same values as the first setup (add `ACME_EMAIL=…`
if you set it then).
`configure-sslip-tls.sh` runs this same script.

```bash
DOMAIN=class.example.com PUBLIC_IP=203.0.113.10 ./scripts/configure-domain-tls.sh
docker compose --profile tls up --build -d
```

Bare-IP servers (no Caddy):

```bash
docker compose up --build -d
```

Notes:
- Chat files are kept in the web container's temporary folder
  (`CHAT_FILES_DIR`, default `<tmp>/classroom-chat-files`) and deleted when the
  class ends. A web restart during a class also removes them.
- Rebuild during a quiet time. Audio and video keep flowing through LiveKit,
  but chat, the roster and the whiteboard pause while the web container restarts.
- Check: open a class, send a PDF in chat, and open the admin's
  *Ongoing classes* view to confirm the teacher's video shows.
- Android and Windows apps keep working, but they don't show the new
  features (several spotlights, mic rules, chat files) until they are rebuilt.

## Upgrading an existing server: lip sync (2026-11-29)

Camera and microphone now reach viewers as one stream, so browsers keep them
in sync. This needs `room.sync_streams: true` in the LiveKit config, which the
template now has. Regenerate the config (keys are kept) and restart LiveKit:

```bash
./scripts/sync-livekit-keys.sh
docker compose up -d --force-recreate livekit
```

Media nodes (`docker-compose.media.yml`): the same setting is in
`infra/livekit-media.example.yaml`; add `sync_streams: true` under `room:` in
each node's config and restart it.

## Upgrading an existing server (secret rotation, 2026-09-30)

An early commit of this repo contained a real LiveKit API secret in
`infra/livekit.yaml`, and early `.env` history contained the Postgres password.
Any server provisioned from those values must rotate:

```bash
git pull                                   # infra/livekit.yaml is no longer tracked;
                                           # git may delete or refuse to overwrite it
ROTATE_SECRETS=1 ./scripts/sync-livekit-keys.sh   # new LiveKit key/secret, NextAuth, Postgres pw
# Existing Postgres volume: apply the new password inside the DB (value read from .env, not echoed)
set -a; . ./.env; set +a
docker compose exec -T postgres psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
  -c "ALTER USER \"$POSTGRES_USER\" PASSWORD '$POSTGRES_PASSWORD';"
docker compose up -d --build --force-recreate
```

Other deploy notes for this release:
- New migration `room_session_id` (applied automatically by the web entrypoint).
- Session cookies are renamed to `__Host-…` over HTTPS and are `SameSite=Strict`:
  everyone is signed out once after the upgrade. Update the Android app too
  (it accepts both cookie names).
- The web container exits at boot if `LIVEKIT_API_KEY` is `devkey`, or if the
  LiveKit/NextAuth secrets are placeholders, too short or known-leaked.

## Scaling (2,500 students, one large box)

See [CAPACITY.md](CAPACITY.md) for the math. On this host:

1. Set `WEB_WORKERS` (default = CPU count, capped so Prisma pools fit Postgres). The web container runs Node cluster on `:3000` (`apps/web/cluster.js`). Local `next dev` is still a single process on `:3000`.
2. Run `./scripts/configure-resources.sh` (docs/CONSTRAINED-DEPLOY.md): it sets `WEB_WORKERS`, `DB_POOL_PER_WORKER` and `POSTGRES_MAX_CONNECTIONS` (compose default 100) for the host. Prisma appends `connection_limit` / `pool_timeout` in `lib/db.ts` if they are missing from `DATABASE_URL`.
3. Postgres `shared_buffers` / `effective_cache_size` / `max_wal_size` are env-driven in compose. `configure-resources.sh` sizes them, and the container memory limits, for the host.
4. Redis `maxmemory` is `REDIS_MAXMEMORY` (default 256mb; the script sizes it). AOF `everysec`, no RDB snapshots, `volatile-ttl` eviction.
5. Compose sets `ulimits.nofile` 1048576 on web, livekit, caddy, redis, postgres.
6. LiveKit: `port_range 50000–60000`, `max_participants 0`, `empty_timeout` 300, `departure_timeout` 10. Optional single-port mux: `rtc.udp_port` in `infra/livekit.example.yaml`. LiveKit uses all cores — leave some for the web workers.
7. PgBouncer is optional and off. Prisma interactive transactions in this repo are not safe in transaction-pooling mode until audited.

Load generator: `scripts/loadtest/` (env credentials only).

## LiveKit / API secret rotation

`infra/livekit.yaml` is gitignored and generated from `.env` by `scripts/sync-livekit-keys.sh`. Never put real keys in `infra/livekit.example.yaml`.

```bash
# New LiveKit key/secret, NextAuth, and (with ROTATE_SECRETS=1) Postgres password.
# Values are written only to the untracked .env; the script does not print them.
ROTATE_SECRETS=1 ./scripts/sync-livekit-keys.sh
set -a; . ./.env; set +a
docker compose exec -T postgres psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
  -c "ALTER USER \"$POSTGRES_USER\" PASSWORD '$POSTGRES_PASSWORD';"
./scripts/sync-livekit-keys.sh    # regenerates gitignored infra/livekit.yaml
docker compose up -d --build --force-recreate
```

After rotation every teacher/student must reconnect (old LiveKit tokens are signed with the previous secret). Do not commit `.env` or `infra/livekit.yaml`.
