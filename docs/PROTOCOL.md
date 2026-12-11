# One system: the contract between server and apps

The classroom is one system: the server (`apps/web`, Next.js + Postgres +
Redis + LiveKit), the student web app (any browser), and four teacher
clients that must behave the same in class:

| Client | Where | Talks to the server through |
| --- | --- | --- |
| Web teacher | `apps/web` (this branch, `main`) | the web app's own code |
| Windows teacher app | `windows` branch (Electron) | `src/shared/web/*`: byte copies of `apps/web/src/lib` |
| Android teacher app | `android` branch, `apps/android` | Kotlin ports, checked against the web code by tests |
| AI teacher | `apps/ai-teacher` | imports `apps/web/src/lib/whiteboard` directly |

This page is the contract. Changing anything here means changing every
client, or keeping the old form working (see *Compatibility rules*).

## Identities and grants (LiveKit)

One LiveKit room per class session: `classroom_<CODE>_<sessionId>`. The
session id rotates when a teacher's permanent room is reopened, so an old
token never joins a new class.

| Identity | Who | Grant |
| --- | --- | --- |
| `teacher_<participantId>` | the teacher (any client, AI included) | publish mic/camera/screen, **publish data**, subscribe |
| `teacher_<participantId>__screen` | Windows native screen publisher (sidecar) | publish screen + screen audio only; no subscribe, no data |
| `student_<participantId>` | a student | subscribe; camera source always granted (sending held by a server mute off the page); mic only while the server allows (`updateParticipant`); **no data** |
| `adminpreview_…`, `adminobserver_…` | admin *Live* page | hidden, subscribe only |

- **One teacher connection per class.** The token route always issues the
  same `teacher_…` identity, and LiveKit lets one connection hold an
  identity: a second device (another tab, the Windows or Android app, an AI
  teacher on the same account) disconnects the first.
- **Teacher presence** = a `teacher_…` identity (not `__screen`) is in the
  room. Students' mics follow it (`lib/teacherPresenceLogic.ts`,
  `docs/TEACHER_PRESENCE_MIC_LOCK.md`).
- Students' publish rights are pushed by the server
  (`lib/livekit.ts` `pushStudentPermissions`); clients never grant them.
- **Dec 9 (Part G) — student camera grant.** `canPublishSources` for a
  student always includes CAMERA. Whether the camera may *send* (on the
  teacher's page, pinned, speaking, spotlighted, observed) is enforced by a
  server mute (`mutePublishedTrack`) plus the client pausing its upstream;
  the publication stays across page turns. Before, CAMERA was removed from
  the grant, which made livekit-client unpublish and republish the camera on
  every page turn. The mic is still governed by the grant.
  - Clients must not unpublish a camera because it is off the page; pause it
    and undo a server mute (`unmute()`) when it is back on the page.
  - **Native apps (on hold):** the Android and Windows student clients, if
    they read the grant to decide whether to publish the camera, now always
    see CAMERA allowed; they should follow `/state` `me.canPublishVideo`
    instead. The teacher apps are not affected.

## Data topics

Only the teacher and the server publish data. Everything a student sends
(chat, hand, strokes, board ops, draw requests) goes to an HTTP route that
checks the permission and relays a server-originated packet with the
student's identity stamped (`by`). **Receivers drop any packet whose sender
is a `student_…` identity** (`lib/realtimePackets.ts` `senderKind`).

Every packet is UTF-8 JSON with `v: 1`.

| Topic | Sender | Packets | Defined in |
| --- | --- | --- | --- |
| `wb` | teacher; server (relayed student ops, snapshot requests) | `ops` `{ops, by?}`, `snap` `{doc, z}`, `chunk` `{id, i, n, d}`, `req` `{to}`, `end`, `laser` `{pts}` | `lib/whiteboard/model.ts` |
| `chat` | server; teacher (`senderRole: TEACHER`) | stored chat message (scope everyone / private) | `lib/realtimePackets.ts` |
| `cls-signal` | server | `hand` `{raised, participantId}`, `draw-req` `{on, participantId}` (no longer sent: students cannot ask, Nov 2026), `draw-allow` `{on, participantId, identity, name, until}` | `lib/realtimePackets.ts` |
| `cls-state` | server | `state` `{spread}` (refetch `/state` within `spread` ms), `mute` `{muted}` (to the named students) | `lib/roomNudge.ts`, `lib/pollPolicy.ts` |
| `draw` | server | legacy stroke relay (`pts`, `del`, `clear`); since Nov 2026 `/draw` accepts strokes only while the whiteboard is open and no client draws them on a screen share | `lib/drawLogic.ts` |
| `cls-snap` | server | `{v: 1, ver}`: a new slide snapshot exists (`ver` = its version, `0` = cleared); audio-only students then `GET /snapshot` | `lib/slideSnapshot.ts` |
| `t-pulse` | teacher (web) | `{"v":1}` once a second, lossy (Dec 9, Part G3). Students who stop hearing it for 3 s show the teacher's last frame with a "reconnecting" banner. Accepted from a teacher identity only. Clients that never send it (the native teacher apps, on hold) never trigger the banner: students wait for a first pulse. | `lib/teacherPulse.ts` |

HTTP polls are a safety net only: while LiveKit is connected the teacher
polls `/state` every 60 s and students every 60-120 s; pushes do the rest
(`lib/pollPolicy.ts`).

## Whiteboard (`wb`)

- One long page per board page (Nov 2026): 1920 wide, fixed top edge (y = 0),
  down to `BOARD_MAX_H` (1080 × 200). Up to 50 pages, 4000 items per page,
  4000 points per stroke.
- `view` `{p, y, h}`: the band the teacher is looking at (throttled to one per
  100 ms while scrolling; kept in the page and in snapshots). Students show
  that band at their own width. Not undoable; students may not send it.
- `img` items carry `src: "asset:<32 hex>"` (uploaded with
  `POST /api/rooms/<code>/whiteboard/asset`, raw JPEG/PNG/WebP body ≤ 2 MB,
  teacher only; `GET …/asset/<id>` for the teacher, admitted students and
  admins who monitor live classes) or, from older boards, a small `data:` URL.
- Items: `stroke` (pen/highlighter, even width; stylus pressure was removed Nov 2026 and an old `pr` field is dropped), `shape`
  (`line`, `arrow`, `rect`, `ellipse`, `tri`, optional fill), `text`, `img`.
  Every item carries `by` (the author's identity).
- Ops: `add`, `pts` (live stroke points), `del`, `clear`, `bg`, `newpage`,
  `delpage`, `go`, `delBy`, `xf` (move/resize), `view` (teacher's scroll band).
- Backgrounds: `white`, `grid`, `lined`, `dots`, `graph`, `black`.
- The teacher's device is the board's host: it applies ops, answers `req`
  with a `snap` (deflated when `z: 1`, split into `chunk`s of 12,000
  characters), and stores the latest snapshot on the server
  (`POST /api/rooms/<code>/whiteboard {action: "snap"}`, debounced) so a late
  joiner gets the board even when the teacher's device is slow
  (`{action: "stored"}`).
- Students draw on the board only while allowed (`draw-allow`); their ops go
  through `POST /whiteboard {action: "ops"}`, are cleaned
  (`sanitizeStudentOps`: their own items only) and relayed with `by`.
- Undo/redo is local to the teacher's device and sent as ordinary ops.
  Snapping a stroke to a shape records two undo steps (shape, then the
  original stroke) in web, Windows and Android alike.

## HTTP endpoints the apps use

All teacher clients sign in with a cookie session (`/api/auth/login`,
`/me`, `/status`, `/logout`, `/change-password`). Writes carry JSON bodies;
the CSRF rules (`lib/csrf.ts`) check `Origin` / `Sec-Fetch-Site` when a
browser sends them, so the apps' own HTTP clients pass as non-browser callers.

| Endpoint | Used by |
| --- | --- |
| `GET /api/teacher/schedule`, `/api/teacher/home` | dashboard (timetable, live class) |
| `POST /api/teacher/sessions/start` | start a timetabled or ad-hoc class |
| `POST /api/rooms/<code>/token` | LiveKit token for the teacher identity |
| `POST /api/rooms/<code>/screen-token` | Windows sidecar token (`__screen`) |
| `GET /api/rooms/<code>/state` | roster, waiting, hands, settings |
| `/mute`, `/hand`, `/spotlight`, `/stage`, `/pin-student`, `/video-panel`, `/settings` | teacher actions |
| `POST /api/rooms/<code>/video-page` `{delta: ±1}` or `{page}` | student-video pages (Prev / Next); answers `{page, pages, pageSize, total, order}`. `/state` carries the same as `videoPage` for the teacher |
| `POST /api/rooms/<code>/snapshot` `{image: base64, type: image/webp\|image/jpeg}`, `DELETE` | teacher: the latest still of the share for audio-only students (≤350 KB, at most one per 4 s; send only when the picture changed). `GET` (teacher or admitted student, `If-None-Match`) returns it, 204 when none |
| `/messages` (+ `/messages/stream`) | chat history and sending |
| `/whiteboard`, `/whiteboard/asset`, `/draw` | board on/off, snapshots, board pictures, student drawing permission |
| `/end`, `/leave` | end the class / leave it running |
| `POST /api/rooms/<code>/client-log` `{e: [{t, k, d?}]}` | Part J connection log (teacher or admitted student; who comes from the session). ≤40 events, ≤24 KB, 12 posts/min per person. `k` is one of the kinds in `lib/clientLogLogic`; `d` holds at most 10 flat keys of numbers, booleans or short codes (no free text). Unknown kinds and values are dropped. Optional for the Android and Windows apps |
| `POST /api/rooms/<code>/mic-blocked` `{kind}` | Dec 10: an admitted student reports their own mic blocked on the device (`kind` = `denied`, `needs-gesture`, `not-found`, `in-use`, `insecure`, `unsupported`, `unknown`), or `{kind: null}` once it works. 20 posts/min. The teacher's `/state` carries `micBlocked` (that kind, or `null`) on each student in `admitted`. **Native apps (on hold):** the Android and Windows student apps do not send it yet, so their students never show the mark. The teacher apps ignore the new field until they add the chip |
| `GET /api/join-teacher/meetings?campus=<name>` | Dec 11 (schedule): public, 60/min per address. 400 for an unknown or inactive campus. Returns `{meetings: [{id, name, presenter, live, scheduledAt}]}` for that campus (meetings for all campuses included): running first, then meetings scheduled later today in the school time zone. `id` is what `POST /api/join-teacher` takes as `code`. **Native apps (on hold):** not used |
| `GET/POST /api/admin/staff-meetings/schedule`, `PUT/DELETE …/schedule/<code>` | Dec 11 Part B: admin (Schedule privilege). GET `{timeZone, presenters, campuses, meetings: [{code, title, teacherId, presenter, scheduledAt, campuses, status: scheduled \| running \| missed}]}`. POST / PUT body `{teacherId, date: YYYY-MM-DD, time: HH:MM (school time), title?, campuses: [] = all}`. PUT and DELETE only before the meeting starts (409 after). **Native apps (on hold):** not used |
| `GET/POST /api/teacher/staff-meeting` | Dec 11 (schedule): GET returns `{allowed, meeting, scheduled[], campuses, timeZone}`; a meeting is `{code, name, campuses, scheduledAt, startedAt, hostUrl, joinUrl}` (`joinUrl` is always `/join-teacher`). POST `{campuses: [names]}` starts now (empty = all campuses); POST `{code}` starts that scheduled meeting (409 while another one runs). **Native apps (on hold):** the teacher apps do not start staff meetings |
| `POST /api/join-teacher` `{name, campus, code}` | Dec 11: web-only staff meeting join; `code` is the `id` picked from the meetings list. 403 "This meeting is not for your campus." when the meeting's campuses do not include the chosen one; 409 when it has not started yet. Running `staffMeeting` rooms only; the joiner gets an ordinary seat (role STUDENT, display name "Name · Campus", joins muted) and the student session cookie, then `{redirect: '/classroom/<code>'}`. **Native apps (on hold):** a teacher app opening a staff meeting room as its host works like a class; the apps have no join-teacher form |
| `POST /api/rooms/<code>/co-presenter` `{participantId \| null}` or `{stopShare: true}` | Dec 11 Part 5: staff meetings only. The presenter (owner teacher) or the current co-presenter sets the one co-presenter, or clears it; `stopShare` is presenter only. The co-presenter's token grants camera, mic and screen share (no data); LiveKit metadata `coPresenter: true`; room state has `coPresenterId`, `me.coPresenter` and `admitted[].coPresenter`. The co-presenter may also call `mute`, `mic-rule`, `stage`, `unmute-ask`, `camera-ask` and `leave` with a `participantId` (not their own). `end` stays presenter only. **Native apps (on hold):** a co-presenter seat in a native student app would get the grant but has no share or roster UI |
| Token response `staffMeeting` (Dec 11 Part 6) | `true` for a staff meeting room: the web page switches to the meeting quality profiles. In a staff meeting every joiner may publish a camera (token `canPublishVideo` true) and room state lists everyone for every joiner. **Native apps (on hold):** they ignore the field; a native student app in a staff meeting would keep its class quality and still subscribe only to the teacher |
| `POST /api/rooms/<code>/messages` `{to: <participantId>}` from a joiner (Dec 11) | Staff meetings only: a joiner may send a DIRECT message to the current co-presenter, and the co-presenter to any admitted joiner; anything else from a student seat is 403. Students' `GET /messages` now also returns DIRECT messages they sent, and the server push includes the sender. **Native apps (on hold):** the student apps still send only `to: 'teacher'`; a native app in a staff meeting would show these DIRECT rows like any DM |
| `GET /api/desktop/windows` | Windows app: latest/minimum version and download link |
| `GET /api/desktop/android` | Android app: same, from `ANDROID_APP_LATEST`, `_MINIMUM`, `_URL` |

The update endpoints let a school roll out a new app version from its own
server: the apps show "update available" (or "update required" below the
minimum) with the school's download link.

## Student videos: pages, not rotation (2026-11-26)

The server decides who may publish camera video (`lib/sample.ts`,
`lib/videoPages.ts`): the students the teacher pinned, then the current page
of **camera-on** students in roster (natural name) order, at most
`maxVisibleVideos` (≤ 6) in all. Nothing rotates on its own any more; the page
changes only on `POST /video-page`, and its contents follow students joining,
leaving and turning cameras on/off. Teacher clients show the tiles in
`/state.videoPage.order` and must not shuffle or rotate them. A teacher-unmuted
student publishes camera outside the page (they get the first tile in the teacher's videos panel; the speaking pop-up was removed 2026-12-01). The old
`/api/sample/rotate` and `/api/rooms/<code>/sample/pin` endpoints are gone. Students report camera on/off with
`POST /camera`; a student camera in standby (device closed because nothing
needs it) is still reported as on.

## Shared behaviour

| Behaviour | Source of truth | Copies |
| --- | --- | --- |
| Whiteboard model, ops, codec | `lib/whiteboard/model.ts`, `codec.ts`, `session.ts` | Windows: byte copies; Android: `wb/` port; AI teacher: direct import |
| Poll intervals, people search, video quality | `lib/pollPolicy.ts`, `peopleSearch.ts`, `videoQuality.ts` | Windows: byte copies; Android: ports |
| Trust rules | `lib/realtimePackets.ts` | Windows: byte copy; Android: `RealtimeTest` |
| Rosters for large classes (150 rows, "Show more", hands first) | web roster | Windows panel, Android `ClassLogic.rosterWindow` |
| Noise removal and voice focus | `lib/audio/voiceSettings.ts`, `voiceProcessor.ts`, `public/audio/voice-focus-worklet.js` | Windows: byte copies; Android: `VoiceFocus.kt` (same constants) |

## Drift checks (CI)

| Check | Fails when |
| --- | --- |
| Windows `tests/webSync.test.ts` (CI checks out `main` beside it) | a shared module or worklet differs from `apps/web` on `main`: run `node scripts/sync-web.mjs` |
| Android `WebParityTest`, `WbV2Test`, `RealtimeTest`, `VoiceFocusTest` | the Kotlin port disagrees with the web model, trust rules or voice constants |
| `apps/ai-teacher` typecheck + tests (CI job `ai-teacher`) | the web whiteboard model changes shape under the AI teacher |

Because the Windows check compares against `main`, web changes to shared
modules land on `main` before the matching `windows` commit is pushed.

## Compatibility rules

1. Receivers ignore unknown packet types, unknown ops and unknown fields;
   senders never rely on an older client understanding a new one.
2. A new op or item kind must degrade on old clients (ignored, never
   corrupting the board): `applyOp` skips unknown ops and pages, and
   `cleanItem` drops items it does not know.
3. `v: 1` changes only for a breaking change, and then clients must accept
   both versions for one release.
4. New server-side permissions are enforced on the server; clients only
   reflect them (a hidden button is never the protection).
5. Minimum app versions (`WINDOWS_APP_MINIMUM`, `ANDROID_APP_MINIMUM`) are
   raised only after the new apps are on the school's download page.
