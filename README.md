# Classroom — Live Online Teaching (MVP)

Privacy-minded live classes: teachers sign in, students join from the school app straight into their class (no waiting room), **selective student video** (only the students on the teacher's current video page publish to LiveKit), **in-class chat** (student→teacher + teacher broadcast/DM), screen share, mute controls. **No recording.**

> **Start here:** [docs/CURRENT_STATE.md](docs/CURRENT_STATE.md) is how everything works today; [docs/DECISIONS.md](docs/DECISIONS.md) lists features that were reversed (don't bring them back); [docs/REGRESSION_GUARDS.md](docs/REGRESSION_GUARDS.md) is what to check before a merge. `docs/archive/` (old audit, reviews, measurements) is history, not status.

## Architecture

```mermaid
flowchart LR
  Browser[Teacher / Student browsers]
  Web[Next.js web :3000]
  LK[LiveKit SFU :7880]
  PG[(Postgres :5432)]
  RD[(Redis :6379)]

  Browser -->|HTTP UI + API| Web
  Browser -->|WebRTC| LK
  Web --> PG
  Web --> RD
  Web -->|tokens / room admin| LK
  LK --> RD
```

| Service | Role |
|---------|------|
| **web** | Next.js 15 App Router (Node cluster) — teacher/student UI, auth, room APIs, student-video pages |
| **livekit** | Open-source WebRTC SFU |
| **postgres** | Teachers, rooms, participants, chat messages |
| **redis** | Video pages, stage, hands, spotlights, presence, mic rules, whiteboard assets |

> **Networking:** `docker-compose.yml` uses `network_mode: host` on a single Linux VM so LiveKit WebRTC UDP/TCP bind on the host NICs and services talk over `127.0.0.1`. Ideal for local demos **and** bare public-IP VPS deploys (see [docs/DEPLOY-VPS.md](docs/DEPLOY-VPS.md)). Optional **Caddy** TLS uses the same host networking via Compose profile `tls` ([docs/DEPLOY-CADDY.md](docs/DEPLOY-CADDY.md)).

### How student video works (pages)

1. Every admitted student may keep the **camera on**. The device itself is
   closed while nothing needs it (camera standby, below), but the camera still
   counts as on.
2. The teacher's video panel shows up to **N** students (`MAX_VISIBLE_STUDENT_VIDEOS`,
   hard max **6**; the panel's 2 / 4 / 6 size sets it, one tile is the teacher).
   Students with their camera on are listed in roster order and split into
   **pages**; the teacher moves with **‹ / ›** in the panel header ("2/9").
3. Only the students on the current page (plus any the teacher **pinned**, who
   keep a tile on every page) **publish** camera video, and only while the panel
   is shown. Everyone else sends no video at all. The SFU grant enforces it.
4. There is **no random rotation**: a page changes only when the teacher turns
   it, or when a student on it joins, leaves or turns their camera on/off
   (picked up within a couple of seconds).
5. A **student the teacher unmutes** sends camera video while unmuted (they get the
   first tile in the teacher's videos panel), wherever they are in the pages.
6. Teachers can **Mute all** students from the roster (there is no unmute-all). Nobody switches a student's mic on remotely: the teacher unlocks and asks, the student decides. **Mic settings** picks who may unmute (only the teacher — default; students with camera on; students any time).
7. **Chat** (sidebar): students message the teacher only; teachers broadcast to everyone or DM one student. History lives in Postgres for the life of the class (cleared from API when room is ENDED). Delivered as a server LiveKit data packet (+ SSE fallback and a slow safety poll). Students cannot publish LiveKit data at all: their messages, hands and drawing go through the API, which checks permissions and relays them.
8. UI always shows **“In class · may be visible”** so students feel present even when not in the sample.
9. **Audio** and **screen share** are not limited by the sample (teacher mute still applies).

Non-sampled video **never leaves the student device**.

### Student live view

Students get a fullscreen exclusive stage — teacher screen share when active (not a student video grid; no screen-share control for students):

- **Floating teacher camera** in the corner (subscribes to the teacher cam track; avatar placeholder when off)
- **Always-visible floating controls** — mic, cam, chat, leave
- Chat opens as a side drawer over the stage
- Waiting state when the teacher has not started screen share yet

If no webcam is available, the app falls back to a **canvas demo camera** so publish/preview still works in headless or permission-denied environments.

On the joining screen, **Not you? Join with a different name** calls `POST /api/auth/clear-student` to drop the student session cookie so another display name can join in the same browser.

### Teach while sharing

Screen sharing needs **Chrome or Edge** (Safari / Firefox show a clear message;
the whiteboard still works there). When the share starts, an **always-on-top
share toolbar** (Document Picture-in-Picture) opens: mic, camera, Videos, Chat,
Roster, Smooth (video playback mode) and Stop. Videos, Chat and Roster open as
panels **inside** that window, which grows to fit them. The class-home toolbar
is locked while sharing; the shared tab or window is brought forward; Stop
returns to the class tab. Entire-screen shares freeze the students' picture
while the teacher is in the class tab. There is no annotation on shares.

### Students are muted while the teacher is away

Whenever the teacher is **not connected** to the LiveKit room (not joined yet,
left, or lost internet), every student is force-muted: the SFU grant has no
microphone, so a student cannot unmute even with a modified client. The student
mic button shows **"Mic locked — teacher not in class"**. When the teacher is
back, students stay muted until they unmute themselves; a teacher mute
(per-student or Mute all) still wins. Presence comes from the live LiveKit
connection via a **LiveKit webhook** — `infra/livekit.yaml` must contain the
`webhook:` block (re-run `./scripts/sync-livekit-keys.sh`). Details:
**[docs/TEACHER_PRESENCE_MIC_LOCK.md](docs/TEACHER_PRESENCE_MIC_LOCK.md)**.

## Media quality

Defined in `apps/web/src/lib/videoQuality.ts`:

| Track | Capture | Encoding |
|---|---|---|
| Teacher camera | 960×540, 24 fps | ≤700 kbps top layer · 640×360 ≤300 kbps · 320×180 @12 fps ≤90 kbps (phones, small tiles, slow links and share time take the lower layers) |
| Student camera | 320×180, 12 fps | single layer ≤120 kbps, sent only while the teacher shows it (its page in the video panel, speaking, or spotlighted) |
| Screen share, slides | up to 2560×1440, 15 fps | Chromium: VP9 `L2T3_KEY` (full + half resolution, 3 temporal layers) ≤3.5 Mbps with a VP8 backup; other browsers: VP8 simulcast 1280×720 ≤1.2 Mbps + captured size |
| Screen share, Smooth (video) mode | ≤1920×1080, 30 fps | ≤2.5 Mbps top / ≤1 Mbps low |

All values are in `apps/web/src/lib/videoQuality.ts` (`MEDIA_PROFILE=low` lowers
them; see docs/CONSTRAINED-DEPLOY.md). Subscribers use `adaptiveStream` (the
SFU forwards the layer that fits the element) and publishers use `dynacast`
(unreceived layers are not encoded). Phones get the half-resolution share layer.

Data saving for students is **automatic** (there is no Quality button since
2026-12-06): Save-Data or 2G starts them in Audio only (no teacher camera, no
live screen share), 3G in Low, and a page hidden for 20 s stops receiving video. In Audio, a student
whose teacher is sharing sees a **still picture of the share** that updates
when the screen changes: the teacher's browser sends a small WebP/JPEG (a text
slide measured ~66 KB at 1280×720) only when the picture changed, at most
every 10 s, and audio-only students download it when told it changed. The
spotlighted classmate's camera follows the same data-saver rules as the
teacher's camera.

**Camera standby (students):** a student's camera device is closed when
nothing needs it, that is when they are not on the teacher's current video
page (or the panel is hidden), not unmuted, not spotlighted or observed, and
their own self-view is not on screen. It closes after 10 s and reopens the
moment it is needed (about a second to reopen). The camera still counts as on
(pages, unmute), so the student does nothing; phones save the battery and heat
of a camera nobody sees. A device that reports
Save-Data or a 2G link starts in Audio only, 3G in Low. A student page hidden
for 20 s (another app, minimised browser, locked phone) stops receiving the
teacher's video until the student is back; audio keeps playing.

## School management

- **Admin** (`/admin`, one account bootstrapped from `ADMIN_EMAIL`): creates
  teachers and assigns them grades/divisions, maintains the weekly
  **timetable** (`/admin/timetable`) and one-off changes. **Ongoing classes**
  (`/admin/live`): live muted tiles of what students see in every running class
  (elapsed time, students connected); click one to sit in as a hidden,
  listen-only observer. See **[docs/ADMIN_ONGOING_CLASSES.md](docs/ADMIN_ONGOING_CLASSES.md)**.
- **Timetable**: weekly slots (teacher, grade, one or more divisions or ALL
  divisions, subject, weekday, start/end, optional term dates) in
  `APP_TIMEZONE` (default Asia/Kolkata). One-off changes: cancel a date,
  substitute teacher / new time / subject, or an extra class. A teacher can
  never have two overlapping slots; a grade-division overlap needs the admin
  to confirm.
- **Teacher dashboard**: today's and the next 6 days' classes. **Start class**
  is enabled from `WAITING_ROOM_EARLY_MINUTES` (default 10) before the start
  until the end; starting the same class again that day reuses the same class
  session. **Ad-hoc classes** are allowed outside the timetable, only for the
  teacher's assigned grades/divisions. A teacher runs one class at a time in
  their permanent room (code unchanged); starting another class ends the
  previous one.
- Every class is recorded as a `ClassSession` (slot + date, or ad-hoc;
  teacher, grade, divisions, scheduled and actual start/end).
- **Students join only from the school app.** Default `SCHOOL_JOIN_MODE=unsigned`:
  a plain link `GET /join?FirstName=…&LastName=…&SID=…&Grade=…&Division=…` (no
  signature or expiry — anyone with a student's SID can join as them; the link
  only looks up an existing student and never rewrites their record; per-SID
  throttle). **Use signed mode in production.** `SCHOOL_JOIN_MODE=signed`: a signed, single-use, ≤120 s link
  `GET /join?t=<JWT>` (EdDSA/RS256 public key preferred, HS256 secret fallback).
  See **[docs/SCHOOL_APP_INTEGRATION.md](docs/SCHOOL_APP_INTEGRATION.md)**.
  Divisions may be letters or words ("Mahaveer"), matched case-insensitively.
  The "no class right now" / "class ended" / countdown pages move the student
  into the class automatically when it opens.
  The school's student ID is the identity key; roll number is display only.
  The student is routed to the class open now for their grade-division
  (combined / all-division and ad-hoc classes included), a countdown for a
  later class today, or "no class right now". The roster shows name, roll
  no, grade-division, timetable and late badges. A student session cannot
  enter another grade-division's class.
  Manual code + name join is off (`ALLOW_MANUAL_STUDENT_JOIN=false`; dev only).
- **No waiting room** (removed Nov 2026): every student goes straight into
  their own class with no approval, muted. That covers late arrivals (no time
  cut-off while the class runs; they are marked late), students who pressed
  **Leave** and come back, dropped connections and device switches. The
  teacher's **Remove** takes a student out of the class now; they can join
  again from the school app. Classes have no size limit.
- **Attendance** per student per class: first joined, admitted, left, total
  connected time (LiveKit webhook joins/leaves, union across reconnects and
  duplicate tabs), late (after start + `LATE_GRACE_MINUTES`), status
  present / late / waited-not-admitted / absent. Admin → **Attendance**
  (`/admin/reports`): per class (scheduled vs actual start, counts, classes not
  held), per student (percentage) and detail, filter by dates, teacher, grade,
  division, subject, CSV export of each. Teachers see their own classes at
  `/teacher/attendance`.
- **Grades & divisions** (`/admin/grades`): the master list behind every
  grade/division dropdown (timetable slots and one-off changes, teacher
  assignments, attendance and student filters, the teacher's ad-hoc start, and
  roster import validation). See **[docs/GRADES_DIVISIONS.md](docs/GRADES_DIVISIONS.md)**.
- **Whiteboard: one long page** (Nov 2026): fixed width, fixed top edge, and it
  keeps going as the teacher scrolls down (wheel, two fingers, PgUp/PgDn, the
  scroll rail, "↑ Top"). Students see the band the teacher is on, scaled to
  their screen width (taller screens show a little more below). **Insert**
  takes a picture or a **PDF**: each PDF page (up to 40) becomes a picture,
  stacked down the board below what is already written; one Undo removes the
  import. Pictures are uploaded once (`/whiteboard/asset`, kept in Redis for
  the class, deleted at the end) and fetched by every viewer, so data packets
  and board snapshots stay small. Export: PNG of what is on screen, PDF of
  every page cut into screen-high sheets. Teacher notices (raised hands,
  permissions) float at the bottom right over the board, so the writing area
  never moves.
- **Student annotation on the whiteboard** (Nov 2026): the teacher decides.
  Every student row in the roster has a pen button: **Let <name> annotate**
  turns the pen tools on for that student only, and the same button stops it
  (the whiteboard meeting bar also lists who is annotating). Students have no
  button to ask. It lasts until the teacher stops it or closes the board, and
  works only while the whiteboard is open (drawing on a screen share was
  removed). The teacher's board has no zoom; it only scrolls.
- **Join form** (temporary, until the school app signs links): first name,
  last name, then **campus, grade, division**, all from the admin's master
  lists (Admin → Grades & divisions). There is no "foundation": a division is
  whatever the admin names it (A, B, Mahaveer…). Only grades 6–10 and the three
  campuses are created on a new server; divisions are never created
  automatically.
- **Lip sync**: each person's camera and microphone are published as one
  stream (`stream: "av"`) and LiveKit runs with `room.sync_streams: true`, so
  browsers keep them in step (a little delay is added to whichever is early).
  On desktops the camera is also held back by the noise-removal delay
  (Chrome/Edge), so the voice is never behind the face.
- **In-app browsers** (opened inside a school app, WhatsApp, Instagram…): the
  camera/microphone notice tells the student to open the link in Chrome or
  Safari, since those built-in browsers often cannot use them.
- **Camera / microphone permission**: "Allow camera / microphone" asks the
  browser straight from the tap. If the browser still shows no popup (it was
  blocked, or Chrome stopped asking after the popup was closed a few times),
  the notice says so and gives the steps for that browser and device. **One student layout** on every
  device/OS/browser (right-side control panel, floating teacher video, floating
  chat). See **[docs/STUDENT_DRAWING_AND_LAYOUT.md](docs/STUDENT_DRAWING_AND_LAYOUT.md)**.
- **Absent is only known for known students**: a student exists in the system
  after their first signed join, or after the admin imports the roster
  (Admin → **Students**, CSV `externalId,name,grade,division,roll`; grade and
  division must be active entries of Grades & divisions).

## Quick start

### Prerequisites

- Docker Engine + Compose plugin
- Ports free: **3000** (web), **5432** (Postgres), **6379** (Redis), **7880/7881** (LiveKit), **50000–60000/udp** (WebRTC). One UDP port per participant; there is no app-level class-size cap. See [docs/CAPACITY.md](docs/CAPACITY.md).

### Secrets (read this before deploying)

- `LIVEKIT_API_KEY` / `LIVEKIT_API_SECRET`, `NEXTAUTH_SECRET` and `POSTGRES_PASSWORD`
  live only in the untracked `.env`. `scripts/sync-livekit-keys.sh` (also run by
  the `configure-*.sh` scripts) replaces missing values, placeholders, the old
  `devkey` key, and any value known to have leaked from this repo's git history
  with fresh random ones. It never prints them. `ROTATE_SECRETS=1
  ./scripts/sync-livekit-keys.sh` forces a full rotation.
- `infra/livekit.yaml` is **generated and gitignored** (template:
  `infra/livekit.example.yaml`). Never commit it: an early version of this repo
  committed a real LiveKit secret, which is why any deployment created before
  2026-09-30 must rotate (see `docs/DEPLOY-VPS.md` → "Upgrading an existing server").
  The template's `room.departure_timeout: 10` only keeps an empty room from
  closing; it does not speed up crashed-participant detection. livekit-server
  v1.13.9 hardcodes that signal ping (5 s interval, 15 s timeout). Do not set
  `rtc.ping_interval` or `rtc.ping_timeout` — this server ignores them. Crashed
  students leave the roster via the web heartbeat. Regenerate
  `infra/livekit.yaml` so production picks up `departure_timeout`.
- The web container refuses to start when a LiveKit or NextAuth secret is
  missing, a placeholder or a known-leaked value.

### Run

```bash
cd classroom   # or: git clone … && cd classroom

./scripts/sync-livekit-keys.sh   # creates .env if needed, generates fresh secrets,
                                 # writes the (gitignored) infra/livekit.yaml
./scripts/configure-resources.sh # sizes workers, Postgres, Redis, memory limits and
                                 # the media profile for this machine

docker compose up --build -d
```

Health check:

```bash
curl -s http://localhost:3000/api/health
# expect: "status":"healthy"
```

### Demo in two browsers

1. **Admin** → set `ADMIN_EMAIL` in `.env`, run `./scripts/create-admin.sh`, read the
   generated password from `secrets/admin-initial-password`, sign in at
   http://localhost:3000/login (you must set a new password) and add a teacher at `/admin`.
   **Teacher** → sign in with the temporary password shown to the admin (must be changed).
   Public self-registration was removed; `/register` redirects to `/login`.
2. Dashboard → **Start class** → you land directly in the classroom (camera starts off; turn it on from the dock)
3. In the classroom header: **Copy invite link** / **Copy code**
4. **Student** (incognito / second browser) → a signed test link from
   `node apps/web/scripts/make-join-link.mjs …` (see docs/SCHOOL_APP_INTEGRATION.md §6) → straight into the class.
   (Or set `ALLOW_MANUAL_STUDENT_JOIN=true` for the old http://localhost:3000/join/{CODE} → name flow.)
5. The student enters the class at once, muted (no Admit step); the teacher sees them in the Roster
6. Try **Chat**, mute / mute-all, screen share (+ Video mode), the video panel's **‹ / ›** pages, unlock a student's mic (they are asked to unmute) and see their tile move first

### Stop

```bash
docker compose down
# wipe data volumes:
docker compose down -v
```


## Deploy on a VPS (public IP, no domain)

```bash
cp -n .env.example .env
PUBLIC_IP=203.0.113.10 ./scripts/configure-public-ip.sh   # your VM public IPv4
./scripts/sync-livekit-keys.sh
./scripts/configure-resources.sh                          # size for this VM (and EGRESS_MBPS=…)
docker compose up --build -d
```

Small VPS (2–4 GB, limited uplink)? See [docs/CONSTRAINED-DEPLOY.md](docs/CONSTRAINED-DEPLOY.md).

Open `http://PUBLIC_IP:3000`. Firewall must allow **3000/tcp**, **7880/tcp**, **7881/tcp**, and **50000–60000/udp**. Full steps: [docs/DEPLOY-VPS.md](docs/DEPLOY-VPS.md).

## Deploy with HTTPS (Caddy + Let's Encrypt)

Needs a **hostname** (not `https://1.2.3.4`). Use your domain, or a free IP name from [sslip.io](https://sslip.io) (e.g. `81-223-254-76.sslip.io` → `81.223.254.76`).

**Own domain:**

```bash
DOMAIN=class.example.com PUBLIC_IP=203.0.113.10 ACME_EMAIL=admin@example.com \
  ./scripts/configure-domain-tls.sh
./scripts/sync-livekit-keys.sh
docker compose --profile tls up --build -d
```

**No domain (sslip.io):**

```bash
PUBLIC_IP=81.223.254.76 ACME_EMAIL=admin@example.com \
  ./scripts/configure-sslip-tls.sh
./scripts/sync-livekit-keys.sh
docker compose --profile tls up --build -d
```

Opens `https://…` and `wss://livekit.…`. Firewall: **80/443**, **7881/tcp**, **50000–60000/udp**; do **not** expose **3000** or **7880** publicly. Full steps: [docs/DEPLOY-CADDY.md](docs/DEPLOY-CADDY.md).


## Backups

Attendance, students, timetable and staff accounts live in Postgres only.
Back it up every night and keep a copy off the server:

```bash
./scripts/backup-db.sh                     # dump to ./backups (newest 14 kept)
BACKUP_COPY_CMD='rclone copy "$1" remote:classroom-backups' ./scripts/backup-db.sh
./scripts/backup-db.sh --restore backups/classroom-<stamp>.dump   # asks first
```

Cron (as root): `17 2 * * * cd /path/to/classroom && ./scripts/backup-db.sh >> /var/log/classroom-backup.log 2>&1`.
Try a restore on a scratch server now and then; a backup nobody has restored is a guess.

## URLs & ports

| URL | Purpose |
|-----|---------|
| http://localhost:3000 | Web app |
| http://localhost:3000/login | Admin + teacher login |
| http://localhost:3000/admin | School admin (teachers) |
| http://localhost:3000/admin/timetable | Weekly timetable + one-off changes |
| http://localhost:3000/admin/live | Ongoing classes (live previews, observe) |
| http://localhost:3000/join | Student join (enter code) |
| http://localhost:3000/join/{CODE} | Direct join link |
| http://localhost:3000/api/health | Health check |
| http://localhost:3000/api/auth/clear-student | `POST` — clear student cookie (rejoin as different name) |
| ws://localhost:7880 | LiveKit WebSocket |

## Environment variables

See `.env.example`. Important:

| Variable | Default | Meaning |
|----------|---------|---------|
| `MAX_VISIBLE_STUDENT_VIDEOS` | `6` | Default sample size for new rooms (hard-capped at 6) |
| `SAMPLE_ROTATION_SECONDS` | `8` | How often the current video page is recomputed from the roster and camera flags (pages never rotate on their own) |
| `LIVEKIT_API_KEY` / `LIVEKIT_API_SECRET` | generated | Admin credential for the SFU. Generated into `.env` and the gitignored `infra/livekit.yaml` by `scripts/sync-livekit-keys.sh` |
| `APP_URL` / `NEXT_PUBLIC_APP_URL` | `http://localhost:3000` | Browser-facing app origin — `http://PUBLIC_IP:3000` (bare IP) or `https://DOMAIN` (Caddy) |
| `NEXT_PUBLIC_LIVEKIT_URL` | `ws://localhost:7880` | Browser-facing LiveKit — `ws://PUBLIC_IP:7880` or `wss://livekit.DOMAIN` |
| `DOMAIN` / `ACME_EMAIL` | _(unset)_ | Domain TLS via `configure-domain-tls.sh`; optional LE account email |
| `LIVEKIT_WEBHOOK_URL` | `http://127.0.0.1:3000/api/livekit/webhook` | Where LiveKit posts room/participant events (teacher presence → student mic lock). Written into `infra/livekit.yaml` by `sync-livekit-keys.sh` |
| `LIVEKIT_USE_EXTERNAL_IP` | `false` | `true` on VPS so ICE advertises the public IP (`sync-livekit-keys.sh`) |
| `LIVEKIT_NODE_IP` | _(unset)_ | Optional pin of advertised IP (set by configure-public-ip / configure-domain-tls) |
| `COOKIE_SECURE` | derived from `APP_URL` | `false` for HTTP / bare IP; `true` behind HTTPS (Caddy) |
| `NEXTAUTH_SECRET` | generated | JWT signing for admin / teacher sessions |
| `APP_TIMEZONE` | `Asia/Kolkata` | Time zone of the timetable |
| `WAITING_ROOM_EARLY_MINUTES` | `10` | A timetabled class can be opened / students can join this many minutes early (name kept for existing deployments) |
| `LATE_GRACE_MINUTES` | `5` | Students arriving later than class start + this are marked late |
| `SCHOOL_APP_JWT_ISSUER` | _(unset)_ | Required `iss` of school-app join tokens (joining is disabled until set) |
| `SCHOOL_APP_JWT_PUBLIC_KEY` / `SCHOOL_APP_JWT_PUBLIC_KEY_FILE` | _(unset)_ | School app's Ed25519/RSA public key (PEM). Preferred; disables HS256 |
| `SCHOOL_APP_JWT_SECRET` | _(unset)_ | HS256 shared secret, only used when no public key is set |
| `SCHOOL_APP_JWT_AUDIENCE` | `classroom` | Required `aud` |
| `SCHOOL_APP_JWT_MAX_LIFETIME_SECONDS` / `_CLOCK_SKEW_SECONDS` | `120` / `30` | Max `exp − iat`; clock tolerance |
| `ALLOW_MANUAL_STUDENT_JOIN` | `false` | Dev/testing: allow the old code + name student join |
| `ADMIN_EMAIL` | _(unset)_ | Email of the single school admin, created on first boot or by `scripts/create-admin.sh` (generated password → `./secrets/admin-initial-password`) |
| `DATABASE_URL` | `postgresql://…@127.0.0.1:5432/…` | Host-network Postgres |
| `REDIS_URL` | `redis://127.0.0.1:6379` | Host-network Redis |
| `MEDIA_PROFILE` | `standard` | `low` roughly halves the SFU's egress per student (docs/CONSTRAINED-DEPLOY.md) |
| `WEB_HOSTNAME` | `0.0.0.0` | `127.0.0.1` behind Caddy (set by `configure-domain-tls.sh`) |
| `TRUSTED_PROXIES` | _(loopback)_ | Extra proxies whose `X-Forwarded-For` is believed for rate limits |
| `TEACHER_SESSION_HOURS` / `ADMIN_SESSION_HOURS` | `24` / `12` | Sliding staff session lifetime |
| `JOIN_SID_RATE_LIMIT_PER_MINUTE` | `6` | Join-link opens per student ID per minute |
| `SCHOOL_JOIN_UNSIGNED_UPDATES` | `false` | Let unsigned links rewrite student details (not recommended) |
| `PARTICIPANT_RETENTION_DAYS` | `30` | Old student participant rows are deleted after this |
| `*_MEM_LIMIT`, `POSTGRES_*`, `REDIS_MAXMEMORY`, `WEB_WORKERS` | sized per host | Written by `scripts/configure-resources.sh` |

## Project layout

```
.
├── docker-compose.yml          # host networking stack (+ optional profile tls / Caddy)
├── .env.example                # copy to .env (gitignored)
├── infra/livekit.example.yaml  # template; infra/livekit.yaml is generated + gitignored
├── infra/Caddyfile             # written by configure-domain-tls.sh
├── scripts/sync-livekit-keys.sh
├── scripts/configure-public-ip.sh
├── scripts/configure-domain-tls.sh
├── scripts/configure-resources.sh  # sizes the stack for the host (CPU, RAM, uplink)
├── docs/DEPLOY-VPS.md          # bare public-IP VPS guide
├── docs/DEPLOY-CADDY.md        # domain + Caddy Let's Encrypt
├── docs/CONSTRAINED-DEPLOY.md  # small VPS / limited bandwidth
├── docs/PROTOCOL.md            # contract between the server and the web, Windows, Android and AI teachers
├── docs/AUDIO.md               # noise removal and voice focus
├── docs/AI_TEACHER.md          # an AI teaching a class (apps/ai-teacher)
├── .github/workflows/ci.yml    # typecheck, lint, unit + integration tests, build, image
├── README.md
├── apps/ai-teacher             # MCP server + orchestrator: an AI as the class's teacher
└── apps/web                    # Next.js app
    ├── Dockerfile
    ├── prisma/
    └── src/
        ├── app/                # pages + API routes
        ├── components/classroom/
        ├── hooks/
        └── lib/                # db, redis, auth, livekit, sample
```

## Key implementation files

| File | Purpose |
|------|---------|
| `apps/web/src/lib/sample.ts`, `lib/videoPages.ts` | Student-video pages (who may publish camera) in Redis |
| `apps/web/src/components/classroom/ClassroomRoom.tsx` | LiveKit room, selective publish, student float UI |
| `apps/web/src/app/api/auth/clear-student/route.ts` | Clear student cookie for rejoin |
| `apps/web/src/app/api/rooms/[code]/*/route.ts` | Join, token, mute, mic rules, state, leave, end, … |
| `apps/web/src/components/classroom/Chat.tsx` | In-class messaging UI |
| `apps/web/src/app/api/rooms/[code]/messages/route.ts` | Chat GET/POST (scoped visibility) |

## Scale design notes

Selective publish is the main lever: at most `N` student cameras + teacher media hit the SFU per room. Server work per class event is O(affected students), not O(class): nudges are targeted, permission pushes are batched with bounded concurrency, students get a trimmed `/state`. See [docs/CAPACITY.md](docs/CAPACITY.md), [docs/SCALING.md](docs/SCALING.md) and, for small boxes, [docs/CONSTRAINED-DEPLOY.md](docs/CONSTRAINED-DEPLOY.md).

## Tests

```bash
cd apps/web
npm test                 # unit tests
npm run lint && npm run typecheck
# integration tests need Postgres + Redis (CI starts them as services):
DATABASE_URL=postgresql://… REDIS_URL=redis://…/1 npx prisma migrate deploy
DATABASE_URL=postgresql://… REDIS_URL=redis://…/1 npm run test:integration
```

## Versions

- **LiveKit server:** `livekit/livekit-server:v1.13.9` (aligned with `livekit-client` 2.x)
- **Next.js:** 15.5, **Prisma:** 5.22, **Node:** 22
- **livekit-client:** `^2.6` (resolves to 2.22.x in lockfile)

## Known limitations (MVP)

- Chat persists in Postgres while the room is LIVE/WAITING; GET returns empty after ENDED. No student-to-student chat.
- Local demos keep `use_external_ip: false`; VPS deploys set it `true` (and usually `LIVEKIT_NODE_IP`) via `configure-public-ip.sh`.
- Bare HTTP on a public IP works (cookies `Secure=false`); browsers may still warn about camera/mic permissions compared to HTTPS. Prefer domain + Caddy (`--profile tls`) for production.
- No TURN on `main` yet — networks that allow only web traffic get no media. TURN over TLS on 443 is prepared (opt-in, not deployed): [docs/TURN-443.md](docs/TURN-443.md).
- No recording (by design).
- Student sessions are cookie-bound to the joining browser (`POST /api/auth/clear-student` to switch names).
- Absent counts cover only students known to the classroom (first signed join or roster import).
- Connected time comes from LiveKit webhooks; if the webhook is not reachable, attendance still records arrival, admission and explicit leave, but connected minutes stay 0.
- Compose uses **host** networking on a single VM (best for LiveKit UDP on a public IP).

## License

Open-source stack (Next.js, LiveKit, Postgres, Redis). App code provided as-is for this MVP.
