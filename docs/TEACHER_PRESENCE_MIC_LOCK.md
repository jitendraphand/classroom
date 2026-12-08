# Students are force-muted while the teacher is not in class

**Rule.** Whenever the teacher is not connected to the class's LiveKit room
(has not joined yet, pressed Leave, closed the tab, or lost internet), no
student may publish a microphone. When the teacher is connected again the
permission comes back, but nobody is unmuted automatically: each student
unmutes themselves. A teacher mute (per-student or **Mute all**) always wins
over presence; presence never un-mutes a teacher-muted student.

## How it is enforced

Presence is the **live LiveKit connection**, never the DB roster.

| Layer | What it does |
|-------|--------------|
| `infra/livekit.yaml` → `webhook:` | LiveKit posts `participant_joined` / `participant_left` / `participant_connection_aborted` / `room_finished` to the web app, signed with the API key/secret. |
| `POST /api/livekit/webhook` | Verifies the signature with `WebhookReceiver` (401 on missing/bad signature or tampered body), ignores events for another session of the same permanent code or an ended class, then runs `handlePresenceEvent` (`lib/teacherPresenceLogic.ts`). Exempt from the browser CSRF guard (`CSRF_EXEMPT_PATHS` in `lib/csrf.ts`): it has no browser Origin and its own auth. |
| Teacher joined / left | Presence is recomputed from `RoomService.listParticipants` (by participant SID, so a duplicate-identity reconnect is handled), stored in Redis `room:<CODE>:teacher-present` tagged with the session id, and every connected student gets `updateParticipant` with microphone removed from `canPublishSources` (plus `mutePublishedTrack` on any live mic) — or restored if the teacher is back and that student is not teacher-muted. |
| Student joined while the teacher is away | That student is locked too (covers a token minted from a stale cache). |
| `GET /api/rooms/:code/token` | Students minted while the teacher is absent get **no microphone** in the grant (`micLocked`). A teacher token mint clears the cached presence so a missed webhook cannot keep the class locked. |
| `setParticipantPublishPermissions` | Every other permission push (sample rotation, mute / unmute all) goes through the same gate, so "Unmute all" while the teacher is away does not re-grant mics. |
| Student UI | `useTeacherLive` watches the LiveKit room: when no teacher participant is connected the mic turns off, the unmute button is disabled and shows **"Mic locked — teacher not in class"**. The mic stays off when the teacher returns. |

Without a fresh webhook record (webhooks not configured, Redis flushed) the
server asks LiveKit directly and caches the answer for 5 s. If LiveKit cannot be
reached at all the check **fails open** (logged) rather than muting the whole
class on an infrastructure error.

## Timing

`participant_left` fires when LiveKit drops the teacher's participant: at once
for Leave / tab close, and for a lost connection after the SFU gives up on it
(roughly 15–30 s). Until then students can still talk; the student UI locks as
soon as their own LiveKit client sees the teacher disconnect.

## Dropped students

This is separate from the teacher mic lock above.

A student who closes the tab disconnects on `pagehide`, and the teacher posts
`/presence` left, so the roster drops them after `STUDENT_GONE_GRACE_MS`
(2.5 s). A crash, kill, or network loss does not send that leave. LiveKit
server v1.13.9 only notices after its hardcoded signal ping (5 s interval,
15 s timeout). `room.departure_timeout` (set to 10 in
`infra/livekit.example.yaml`) is how long the room stays open after the last
participant leaves, not how fast a crashed participant is removed.
`rtc.ping_interval` and `rtc.ping_timeout` are not config keys on this version.

The student client posts `POST /api/rooms/:code/heartbeat` every 2 s (Redis
`room:<code>:student-hb`). The roster shows "Reconnecting" when the last beat
is 4 s old and hides them at 7 s unless a beat or a new join arrives. The
teacher also marks "Reconnecting" on `ConnectionQuality.Lost` and hides them
after 5 s if the quality does not recover. A student who reconnects inside
that window stays or reappears. The seat stays ADMITTED.

A tab left in the background for a long time can have its timers throttled
(Chrome eventually fires them about once a minute). That student may drop off
and reappear on the next heartbeat. The seat stays ADMITTED.

## Deploy

1. `./scripts/sync-livekit-keys.sh` — regenerates `infra/livekit.yaml` with the
   `webhook:` block (`LIVEKIT_WEBHOOK_URL`, default
   `http://127.0.0.1:3000/api/livekit/webhook` for host-network compose).
2. `docker compose up -d --build --force-recreate livekit web`.
3. Check: `docker compose logs livekit | grep -i webhook` shows no delivery
   errors after a teacher joins; students' mic buttons unlock.

Without the webhook, students who join before the teacher keep a mic-less token
until they reload, and a teacher leaving does not revoke mics server-side (the
student UI still locks).

## Admin "Live" card: teacher connection status (Dec 8)

The card used to say "Teacher away" the moment one media-server snapshot missed
the teacher, so a two-second reconnect read as away (and hid the student count).
It now shows one of:

| Badge | Meaning |
|---|---|
| Connected | the teacher's class tab reports a live media connection |
| App in background | phone/tablet: the class page is hidden (iOS/Android may cut it) |
| Reconnecting · Ns | the tab reports reconnecting, stopped reporting while visible, was closed/reloaded, or the media server just lost it (for up to 20 s) |
| Away since hh:mm | gone for more than 20 s, or pressed Leave (at once) |
| Not connected | no connection seen in this class yet |

Sources (`lib/teacherLinkLogic.ts`, `lib/teacherLink.ts`, Redis hash
`room:<code>:teacher-link`):
- the class tab beats `POST /api/rooms/<code>/teacher-beat` every 2 s and on
  every connection change, plus a `closing` beacon on tab close/reload;
- the LiveKit webhook records the teacher's link up/down at once (no grace);
- `/leave` records Left; a new teacher media token clears it;
- the media server's participant list when there is no webhook record.

The admin page polls every 2 s; the status is read fresh from Redis on every
request, counts are cached for 4 s. A dropped network shows Reconnecting after
about 5 s (two missed beats); a closed tab or Leave within about 2 s.

## Admin talk: when a connection drops (Dec 8)

The admin / sub-admin "Speak to class" and "Private talk with teacher" now recover by themselves:

- **Admin's browser or network dies during a private talk.** The server sees the admin's voice connection leave (LiveKit webhook) and waits 8 s (`VOICE_DROP_GRACE_MS`). If it has not come back, the talk ends and the teacher is told at once. The teacher's page also checks for itself: if the admin's voice is missing for 12 s, the teacher leaves private mode, so the class hears the teacher again even if the webhook is late. Measured locally: students hear the teacher again about 33 s after the admin's browser was killed (before: up to 105 s, until the talk lease ran out).
- **Admin's mic connection drops but the page is still open.** The admin's page reconnects by itself (after 1 s, then 3 s, then 6 s) and keeps the same talk. It shows "Your mic connection dropped. Reconnecting…". If all three tries fail, the talk ends with "Your mic was disconnected. Press Speak again to continue." Measured locally: back in about 2 s.
- **Teacher's mic after a private talk.** The teacher's mic goes back to how it was, except when the teacher muted during the talk: then it stays muted (`keptMicAfterPrivate`).

## Teacher disconnects: log, Try again, second device (Dec 8, Part D)

**Drop log for the admin.** Each time the teacher's class connection drops and comes back, the teacher's page reports it once it is back (with the next 2 s beat to `/api/rooms/<code>/teacher-beat`, field `drop`). The server keeps the last 20 per class in Redis (`room:<code>:<session>:teacher-drops`, 12 h).
- The kinds are:
  - **reconnect:** the network blipped, or the device went offline, and LiveKit recovered by itself.
  - **rejoin:** the connection was lost and the page rejoined.
  - **reload:** the class tab was closed or refreshed and opened again within 30 minutes.
- Each report carries:
  - how long the teacher was gone;
  - the LiveKit reason, if any;
  - whether the tab was in the background;
  - whether the browser said it was offline;
  - the network type, if the browser tells (4g, wifi…);
  - whether it is a phone or tablet.
- Leave and End are not counted.
- **Where the admin sees it:**
  - the *Live* card shows "⚠ N drops · last hh:mm: cause";
  - the class's live view lists every drop ("13:59 · 8 s · Device lost internet · 4g").
- The causes in plain words come from `dropCause()` in `lib/teacherLinkLogic.ts`.

**Try again.** When the class page cannot load or rejoin, it now shows the error with a **Try again** button, which gets a fresh token and a new connection.
- A network failure while loading now shows this screen instead of a spinner that never ends.
- If the teacher's sign-in has ended (401), the button is **Sign in again** instead.

**Second device.** A teacher who signs in while their class is live on another device first sees a warning: "You are teaching "<class>" on another device right now."
- "Live" means the class tab is connected, in the background, or still reconnecting.
- **Sign in here and move the class** signs in. The other device leaves the class and gets the existing "opened on another device" screen. This device goes straight into the class. Students stay in the class.
- **Cancel** changes nothing.
- There is no warning when:
  - the teacher is Away;
  - this browser already holds that teacher's session;
  - the browser has no JavaScript (the plain form signs in as before).
- The server answers `409 {inClass: {code, title}}` until the page re-sends with `takeover: true`. A wrong password still gets the usual 401, so the warning never shows without the right password.
