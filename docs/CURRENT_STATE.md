# Current state (as of 2026-12-10)

This is how the product works **today**, area by area, in short.
- Deeper detail is in the topic docs linked from each section.
- Why things are the way they are, and what was tried before: [DECISIONS.md](DECISIONS.md).
- If this page and an older doc disagree, this page wins. If this page and the code disagree, the code wins: fix this page in the same commit.

**Branch status:**
- `main` is at `c1b47e6` (Dec 7).
- Parts A–G (Dec 8–9, listed at the end) are on a `claude/...` work branch, awaiting the owner's OK to merge.

**Clients:**
- The **web app is the product.** It runs in every browser for students, teachers and admins.
- The Android and Windows teacher apps live on their own branches and are **on hold**. They lag behind the web: no Dec changes, and they still read the old `spotlight` field.
- The AI teacher (`apps/ai-teacher`) has not been updated since Oct 29. Its `admit` tool calls `/api/rooms/:code/admit`, which no longer exists (the waiting room is gone).

## People and sign-in

- **Staff** (teachers, admins) sign in at `/login`. Signing in on a new device signs the account out elsewhere.
  - On the branch (Part D): if the teacher is live in a class elsewhere, the login first warns them and offers "Sign in here and move the class".
- **Admins:**
  - SYSTEM admin plus sub-admins with privileges: monitor live, view reports, manage teachers, timetable, speak in class.
  - Report-only sub-admins do not see the teacher list.
  - The system admin can create a full-privilege deputy, who still cannot manage admins.
- **Students** arrive two ways:
  - from the school app's link (`/join?...`, unsigned or signed; signed is the target);
  - from the temporary **"Join the class" form** on the homepage. It asks first name, last name, then campus → grade → division, all from the admin's master lists. `ALLOW_NAME_JOIN=false` turns the form off.
- **Students are routed** to the most specific live class for them: their own division beats an all-divisions class. If nothing is live, they see a countdown or "no class right now".

## Admission and attendance

- **No waiting room, no class-size limit.** Every student goes straight in, muted:
  - late arrivals;
  - students who pressed Leave and came back;
  - dropped connections and device switches.
- **Remove** (the roster's last icon, needs a second tap) is a kick. The student sees "Join again" and may rejoin.
- **Attendance:** present or late needs an admission **and** a real LiveKit connection.
  - Admitted but never connected counts as absent.
  - Connected time comes from the LiveKit webhooks.

## Teacher in class

- **Full screen:** when a class opens, the teacher is asked "Full screen / Not now", once per class in that tab (Dec 14, `lib/fullscreenAsk`): a rejoin or reconnect does not ask again; a new tab, or the same tab 4 h later, does. Nothing is enforced. `tests/dec14fullask.test.ts`.
- **Class home:**
  - The videos fill the stage as a grid: teacher plus this page's students (up to 5), with a pager in the header.
  - Tile order: speakers → raised hands (earliest first) → pinned → page order.
  - **Camera-off students (Dec 14):** free tiles after the cameras are filled with camera-off students by name (`afterIdentities`, `offCameraPage` in `lib/classSlots`), each a named tile with the usual controls (hand, camera, chat, mic) and the pin. A pinned camera-off student keeps a tile on every page; the others are paged with their own ‹ Off 1/5 › control in the panel header when they do not fit. The camera pages (Prev / Next) are unchanged. `tests/dec14tiles.test.ts`.
    - Why: in the Dec 13 live test students with the camera off had no tile, so the teacher could not see or unmute them from the panel.
  - **Every tile** has a mic badge. The bars move while the person speaks.
  - Teacher's controls on a student tile: hand (tap to lower), camera (tap to ask the student to turn it on), chat (private chat), mic.
- **Toolbar:**
  - One **Leave / End** menu: "Leave class", or "End class for everyone" with a confirmation.
  - The "Roster" button carries the hand count.
- **Roster:**
  - Raised hands come first, with an amber bar and a numbered badge.
  - Per row: spotlight star, mic, annotate pen, Remove.
  - Rows are sorted by natural name order (Student 2 before Student 10).
  - Chat and roster windows are resizable and close-only. They may cover the toolbars, open where they cover nothing, and the last one touched is on top.
- **Students' mics:**
  - The teacher **never switches a student's mic on**. One click on a locked or muted mic unlocks it and asks the student (30 s pop-up: Unmute / Stay muted). The teacher sees the answer.
  - **Mic settings** beside Mute all has three rules (`lib/micRules.ts`): only the teacher (the default), students while their camera is on, students any time. The rule is stored per class session.
  - **While a YouTube video shows (Dec 14):** the two self-unmute rules pause and work like "only the teacher" (`effectiveMicRule`, `getEffectiveMicRule`, `lib/micRuleApply`). Self-unmuted mics are switched off when the video opens; students see "Your teacher is playing a video. Raise your hand to speak." The teacher's own "Let … speak" still works, and that student sees a headphones hint while the video plays. The stored rule comes back when the video closes. `tests/dec14ytmic.test.ts`.
    - Why: in the Dec 13 live test the class heard the video twice: open student mics near speakers sent it back a moment late.
  - Students are force-muted while the teacher is not connected (enforced through the LiveKit grant). See [TEACHER_PRESENCE_MIC_LOCK.md](TEACHER_PRESENCE_MIC_LOCK.md).
- **Teacher's own mic:**
  - On computers, a self-muted mic stays published but sends nothing, so unmute is instant (about 150 ms).
  - Phones and tablets close the mic.
  - Noise removal: Enhanced (RNNoise, the default) or Stronger (GTCRN), plus voice focus for teachers. See [AUDIO.md](AUDIO.md).
  - Teacher voice is Opus at 48 kbps. The mic and speaker pickers follow headsets.
- **Camera:** with two or more cameras, each "turn on" asks which one (Front/Back, or webcam names). The next click turns it off.
- **Spotlight** up to 4 students (`MAX_SPOTLIGHTS`). Students see one Spotlight window (2×2 from three).
- **Chat:**
  - Students message the teacher only. The teacher writes to everyone or privately.
  - The chat opens at the first unread message and doesn't jump while you read.
  - The To: picker searches by name or SID.
  - **Files up to 20 MB** (PDF, pictures, Office). Downloads follow the chat visibility rules, and the files are deleted when the class ends.
- **YouTube watch together:** students play the teacher's video in step (embedded player; nothing goes through LiveKit).
  - **Start and stalls (Dec 14):** a new video starts paused at its start (`cue`) and the class plays only once the teacher's own player plays; students load it paused meanwhile. When the teacher's player buffers for more than 1 s (`TEACHER_BUFFER_PAUSE_MS`), the class is paused at the teacher's point and resumes with the teacher. `tests/dec14yt.test.ts`.
    - Why: in the Dec 13 live test students were seconds ahead: the class was set playing before the teacher's player had loaded, and the teacher's buffering was never reported.

## Screen share (teacher)

- **Chrome/Edge only.** Safari and Firefox get a clear "sharing needs Chrome/Edge" message, and the whiteboard still works there.
- **Share toolbar window:**
  - It is an always-on-top **Document Picture-in-Picture** window.
  - Its Videos, Chat and Roster panels open **inside** that window, which grows to fit them.
  - It has no mini or collapsed mode. If it is closed mid-share, a notification or the next click brings it back.
- **During the share:**
  - The class-home toolbar is covered with "You're sharing. Use the share toolbar."
  - The shared tab or window is brought forward.
  - **Order (Dec 14):** the share toolbar opens only **after** Chrome's picker returns, however long the teacher takes to pick. The picker's Share click gives fresh user activation for the Document PiP window, and the class tab no longer blurs before `setFocusBehavior('focus-captured-surface')`, so Chrome brings the shared tab forward with the toolbar on top. If Chrome still refuses the window, it logs "toolbar NOT opened" and the next click or auto-PiP opens it. `?shareOrder=before` brings back the old order for testing; `?debugShare=1` logs each `[share +ms]` step to the console. `tests/dec14shareorder.test.ts`.
    - Why: opening the toolbar before the picker blurred the class tab, so Chrome ignored the focus request and the class tab stayed in front. Real-picker test on Dec 14: old order, class tab stayed in front; new order, shared tab in front with the toolbar on top for picks of 4 s, 15 s and 42 s.
  - No floating video panel is shown on the class tab.
- **Entire-screen share:** the students' picture freezes while the teacher is in the class tab (Chrome/Edge).
- **No annotation on any screen share.**
- **Modes:** slides (15 fps, up to 1440p, ≤3.5 Mbps top layer) and Smooth (1080p30, ≤2.5 Mbps).

## Whiteboard

- **Board:** one long page, fixed width, scrolling down to 200 screens.
  - The teacher scrolls (wheel, two fingers, PgUp/PgDn, the rail, Top). There is **no teacher zoom and no Pan tool**.
  - Students follow the teacher's band and keep their own zoom.
  - Pen strokes have even width; there is **no pen pressure**.
- **Tools:** select/move/resize, hold-to-snap shapes, laser, triangle, fills, dots and graph paper.
  - Typed text appears to students live, while the teacher types.
- **Insert:**
  - Pictures.
  - PDFs, as pages stacked down the board (up to 40). The PDF is rendered in the browser, then in the browser at a lower resolution, then on the server with poppler.
  - **Word, PowerPoint and Excel files**, converted by the isolated `office-convert` LibreOffice container.
- **Annotation by students:** only when the teacher grants it per student (the pen icon in the roster). Students have no "ask to draw" button.
- **Stop / Pause:** Pause keeps the board in this tab and shows a "Resume board" button. Stop clears the board.
- **Server copy of the board (Dec 10, Part 5; `lib/wbSnapStore`):** the teacher's page saves the board to the server (late joiners and reconnecting students load it when the teacher's device cannot answer).
  - Only one save runs at a time. Changes made during a save are saved once, after it.
  - Bigger boards are saved less often: every 5 s under 100 KB, 10 s under 300 KB, 20 s above.
  - A failed save waits 10 s, 20 s, 40 s, then 60 s at most before the next try. A save still running after 25 s is given up.
  - Why: on Dec 9 one class with a big board (83–480 KB per save) had 74 saves time out after 30 s. New saves kept starting every 5 s while old ones were still uploading, on the teacher's upload that also carries voice and camera.
  - Measured locally with saves forced to fail: tries at +10 s, +20 s, +40 s; after recovery, back to one save about every 6 s.
- **Export:** PNG of the visible band, or PDF of the whole board.
- **iPad:** the board blocks text selection and the iOS callout, so the Pencil doesn't select page text.

## Students in class

- **No page translation (Dec 10):** the class page (`app/classroom/[code]/layout.tsx`) carries `<meta name="google" content="notranslate">`, a `translate="no"` wrapper, and `NoTranslate` marks `<html>` with `translate="no"` and `notranslate` while the page is open (removed when you leave it; other pages can still be translated).
  - Why: Chrome's translate replaces React's text nodes; React then throws `NotFoundError: removeChild` and the class page crashed (4 cases on Dec 9, Android). `tests/dec10notranslate.test.ts`.
- **Layout:** one layout on every device.
  - The right-side control panel becomes a bottom row on portrait phones.
  - The teacher's video floats.
  - The status badge and the class-info "i" sit in the lower-left corner.
- **Full screen** follows the student rules (`useStudentFocus`):
  - real fullscreen where available;
  - pseudo-fullscreen on iPhone;
  - on iPad, typing leaves fullscreen for the moment of typing.
  - See [STUDENT_DRAWING_AND_LAYOUT.md](STUDENT_DRAWING_AND_LAYOUT.md).
- **Asking to speak:** students use **Raise hand** only.
- **Data saving is automatic only**; there is no Quality button.
  - Save-Data or 2G means audio only, and 3G means low.
  - A page hidden for 20 s stops receiving video.
  - Audio-only students get slide snapshots.
- **Student camera:**
  - 320×180 at 12 fps, ≤120 kbps.
  - It *sends* only when the camera is on the teacher's current page, pinned, speaking or spotlighted. Off the page it stays published but paused, held by a server mute (Part G); the grant always allows the camera.
  - The device closes after 10 s when nothing needs it (camera standby). The publication is kept (muted) and the picture is swapped back in place when needed.
- **Mic blocked on the student's device (Dec 10, Part 2):**
  - The student's page tells the server (`POST /mic-blocked`, `useMicBlockedReport`) when the mic is blocked, and again when it works. It reports on joining if the browser setting already says "blocked", when a try to use the mic fails, and when the setting changes.
  - The block counts as cleared only on proof: the browser setting turns to "allowed", or the mic actually goes live. Dismissing the notice or turning the mic off does not clear it.
  - The teacher sees a chip on the student's roster row ("Mic blocked", "Mic busy", "No mic", "Mic not allowed"), with a tooltip saying what it means. When the student has a tile on screen, it also gets an amber "!" next to the mic. These come from `/state` `micBlocked`, for the teacher only.
  - The student sees the fix as numbered steps (`permissionDeniedSteps`). Samsung Internet has its own steps, because it has no tune icon.
  - Why: on Dec 9, 218 students joined with the mic blocked (161 on Android Chrome). The teacher only saw a student who stayed silent after being unmuted.
- **Student mic on phones and tablets:** self-mute keeps the publication, muted, with the mic device released (no call audio mode). Unmute re-opens the device inside the same publication (Part G).

## Media

- **Quality settings** are in `apps/web/src/lib/videoQuality.ts`:
  - Teacher camera: 540p24 ≤700 kbps, with 360p and 180p layers.
  - `MEDIA_PROFILE=low` lowers everything for small servers.
- **Lip sync:** camera and mic are published as one stream (`av`), with LiveKit `room.sync_streams: true`.
- **Video tiles** fit the whole picture over a blurred copy of it; nothing is cropped.
- **Join tokens** last 90 minutes (`LIVEKIT_TOKEN_TTL_SECONDS`).
- **Reconnects (Part G):**
  - A short drop resumes the LiveKit session. A session too big to resume (≥200 m-lines, `lib/resumeGuard`) skips the resume and rejoins straight away; LiveKit refuses resume messages over 2 MiB.
    - Since Dec 10 "too big" is measured in bytes: the local and remote session descriptions of both connections, ≥1.2 MB (`RESUME_SDP_BYTE_LIMIT`). The m-line count (≥200) is only the fallback. Why: on Dec 9, 6 teacher and 2 admin resumes went over 2 MiB with only 66–159 tracks, so the m-line estimate never fired.
    - Telemetry `resume` logs `{phase: big|rejoin, mlines, kb}` when a session turns big and when a big drop rejoins (the rejoin counts as a problem in the admin timeline). `tests/dec10resume.test.ts`.
  - A rejoin restores the person's own mic and camera choice (`lib/mediaChoice`); a student's mic always comes back off.
  - A reconnect stuck for 25 s (teacher: 15 s) is torn down and rejoined (`ReconnectWatchdog`, `lib/rejoinPolicy`).
- **Teacher drop (Part G2, G3):**
  - The teacher's rejoin starts at once and retries about every second. It waits until the LiveKit server answers a plain `GET /` (`livekitAnswers`), then reconnects with the token it already holds (≥2 min left). A fresh token is fetched in the background; an ended class or a signed-out device still stops the tab.
  - Why: after a cut, requests to the app stayed stuck behind TCP back-off and the browser's per-host limit for 20 s or more. Measured with a real cut of the teacher's traffic: 60 s cut → the students see the teacher again 6–8 s after the network returns (before: 12–30 s, sometimes never); 25–30 s cut → 6–11 s; 8 s cut → LiveKit's own resume, no rejoin.
  - The camera stream is parked for 8 s when the class view unmounts and taken back on the next mount (same camera only; `lib/cameraPark`).
  - **Screen share survives a rejoin (Dec 14, `lib/sharePark`):** when the class view unmounts while the teacher still shares, the live capture (and its tab sound) is parked for up to 2 min and published again on the new Room, with no new screen picker. LiveKit stops published tracks when a Room disconnects, so the share is now always published as clones (or the mask's output) and the raw capture is kept. Chrome's "Stop sharing" during the rejoin, the 2 min limit, Leave or the class ending stop it. The rejoin's token fetch (`/token?rejoin=1`) no longer clears the stage, and the share-ended check treats an unpublish during a reconnect with a live capture as not ended. If publishing again fails, the teacher sees "Your screen share stopped while the class reconnected. Share again to continue." Telemetry `media` logs `phase: park` and `resume`. `tests/dec14share.test.ts`.
    - Why: in the Dec 13 live test, tab shares on a weak uplink dropped 20–35 s in; the rejoin lost the share and students stayed on "Waiting for teacher screen" until the teacher shared again.
  - `LiveKitRoom` gets stable `onError` / `onConnected` handlers: a new `onError` on every render made the library call `room.connect()` again, which restarted a dropped Room behind the rejoin's back. Our own aborted connect (`Cancelled`) is not treated as a failed connect.
  - Students keep the last frame of the teacher's screen or camera with a banner ("Your teacher's connection is weak. Reconnecting…") within ~3 s of the teacher going silent (`TeacherHold`, `lib/teacherHoldLogic`). The teacher's page sends a 1-per-second lossy pulse (`t-pulse`, `lib/teacherPulse`) because LiveKit's connection quality stayed "excellent" through the cut. The frame shows for up to 45 s, then the banner alone. It clears when the teacher's video plays again. A real Leave (CLIENT_INITIATED) shows no banner.
- **Student retry cap (Part H):** a student whose connects keep failing (no successful connect in between) stops retrying on their own once **both** limits are reached: 5 failures in a row **and** 2.5 minutes since the first of them. They then see "We can't connect you to the class" with what to try: another network, Chrome or an updated browser, or wait a minute (`data-testid="cant-connect"`; `STUDENT_CONNECT_FAIL_CAP`, `STUDENT_CONNECT_GIVE_UP_MS` and `stopRetrying` in `lib/rejoinPolicy`). "Try again" starts a fresh count. Teachers are never capped.
  - Why: Dec 8 logs showed students on blocked networks retrying for the whole class, each try a full join on the SFU.
  - Fixed Dec 9: the first version counted failures only. With the growing waits, the 5th failure came 15–30 s after the first when the SFU refused connects at once (a busy class start, a brief network drop), so students gave up far too early. Now: refused-at-once connects give up after 2.5–2.8 min (8–12 tries); timed-out connects (20 s each) after about 3–3.3 min (6–7 tries). `tests/dec9retrycap.test.ts` replays both.
  - Measured before the fix, with LiveKit blocked for one student: the screen after 82 s (5 timed-out tries), no further tries, and "Try again" joins once the network is back.
- **Teacher on a slow network (Part G4, reworked Dec 10; `TeacherNetGuard`, `lib/netDegrade`):**
  - Every 2 s (worker timer, so also while the teacher is in another tab) the teacher's page reads its own WebRTC stats: fresh upload loss and RTT, the camera's bandwidth limit, and download loss. LiveKit's own connection rating is **not** used.
  - Two independent tracks:
    - **Upload** (upload loss ≥8%, RTT ≥800 ms, or the camera "bandwidth limited" for 15 s without a break): 1 teacher camera sent at its lowest layer only; 2 teacher camera paused (publication kept).
    - **Download** (loss ≥8% on received video): student videos paused at the SFU.
  - 10 s of trouble on a track → one step down on that track. Voice, board and screen share are never touched.
  - 30 s of good samples → one step up. A relapse within 60 s doubles the wait (max 2 min). For 30 s after an upload step up only loss and RTT count, because the browser's bandwidth estimate needs ~25 s to climb back.
  - The teacher sees what was done ("Your internet is slow: your camera is sent at low quality. Voice, board and screen share continue."), and "Your internet is better" when back to normal. The levels carry over a rejoin. Telemetry `netlevel` logs one combined level (0–3) plus `up` and `down`.
  - Why reworked: on Dec 9 (first day live) teachers spent 56% of class time stepped down; 85% of the 336 step-downs had no loss or high RTT behind them, only LiveKit "poor" (45% of the time with the camera on, 3% with it off) and/or a briefly bandwidth-limited camera, and the first step paused student videos, which does not help an upload problem. See DECISIONS.md.
  - Measured Dec 9 (first version) with the teacher's upload throttled: 250 kbit/s → first step after 9 s; 80 kbit/s → camera paused after 24 s. With the Dec 10 timings expect ~10–25 s to the first step.
- **Whiteboard while the teacher is offline (Part G5):** a board change that cannot be sent is kept, not dropped (before: retried for 1.6 s, then lost). The board is marked as owed and sent whole (every queued change, in order) as soon as the connection is up, including after a rejoin, whose first snapshots used to give up before the new connection was ready. The server's stored copy is refreshed at the same time. The teacher sees "You are offline. Keep writing…" on the board. Measured with real cuts: 10 s and 40 s → all strokes drawn during the cut reach the student ~3 s after the network returns.
- **TURN:** TURN over TLS on port 443 (Part E) is on `main`, opt-in, and **not switched on** on the school's server. See [TURN-443.md](TURN-443.md).
  - Dec 9 logs: no connection in the whole day went through a relay (there is none to use). 25 students connected over TCP only. Two of them show the cost of having no relay: one Samsung Internet student failed 99 joins with ICE stuck in "checking" (UDP blocked), and one iPhone student on TCP only dropped again and again.
  - Dec 10 (Part 3): the scripts were dry-run again on a throwaway copy. The main-server and media-node configs generate correctly, the pinned layer4 Caddy (v2.11.9) accepts both Caddyfiles, and `TURN443=0` removes what `TURN443=1` added. Switching it on is a server change and needs the owner's OK.
  - Turning it on is one script run: `TURN443=1 ./scripts/configure-domain-tls.sh` writes the TURN block, the layer4 Caddyfile and `COMPOSE_FILE=docker-compose.yml:docker-compose.turn443.yml` into `.env`, so a plain `docker compose up` uses the layer4 Caddy image. `TURN443=0` removes all three, but leaves a `COMPOSE_FILE` the admin set by hand.
  - Media nodes: `scripts/configure-media-node.sh` writes the node's `infra/livekit-media.yaml` (now gitignored; before, the hand-made copy with the node's secret could be committed by mistake). It also generates the node's own key pair in its `.env`, and with `TURN443=1` writes a layer4 Caddyfile plus the `docker-compose.media-turn443.yml` overlay. It prints the `LIVEKIT_SERVERS` line with the key and secret as placeholders. The main and media scripts share the TURN, layer4 and ICE-exclude pieces in `scripts/lib/livekit.sh`.
  - `scripts/check-turn443.sh` (with `MEDIA=1` on a media node) is read-only. After start-up it checks the config, DNS and the certificate, and sends a real STUN request over TLS on 443 to prove LiveKit's TURN answers there, not the website. It also checks UDP 3478, the website, and LiveKit signalling.

## Admin

- **Today tab:**
  - grouped by campus;
  - status chips: All, Needs attention, Live, Late, Later today, Not held, Done.
- **Live tab:**
  - zero-stream overview cards;
  - "Give a substitute" for late classes;
  - End class for everyone, with a confirmation.
  - **Empty room (Dec 10, Part 4):** a class whose media room has nobody in it (no student connected, by the media server's count, and the teacher "Away") gets a red border. It also gets a strip, "Room empty — teacher dropped · N min", with its own End class button. A line above the cards counts these classes (`emptyRoomView` in `lib/liveClassesLogic`).
    - Never ended automatically: the admin decides, because a teacher on a bad network may still come back. The attendance fallback count never marks a room empty.
    - Why: on Dec 9 an empty class stayed "Live" until the admin noticed it. LiveKit closes an empty room after 5 min (`empty_timeout`), but the class itself stays open.
    - Not changed: the server still sends `cls-state` nudges to a room LiveKit has closed. Dec 9 logged 12 such failed sends in the whole day; each is caught and nothing waits on it.
- **Observe page** (`/admin/live/<code>`):
  - a hidden, listen-only observer, with a student grid and an audio toggle.
  - With the **Speak in class** privilege: Speak to class, or Talk privately with the teacher. One talk per class; it ends after 10 min of silence, on Stop or on leaving the page.
  - The teacher gets a banner and a chime.
  - See [ADMIN_ONGOING_CLASSES.md](ADMIN_ONGOING_CLASSES.md).
- **Timetable:**
  - Weekly slots are only for the teacher's assigned audiences.
  - One-off changes: Cancel, Substitute teacher, Time change, Swap two teachers for a day.
  - A substitution can merge into the substitute's class when the grade matches and the times overlap fully.
  - Starting an extra class asks "Open your timetabled class instead?" when one overlaps.
- **Grades and divisions** (see [GRADES_DIVISIONS.md](GRADES_DIVISIONS.md)):
  - **Divisions belong to campuses.** There is no foundation.
  - Each campus, grade and division has a main **code** plus up to two extra codes (aliases still route old links).
  - "Edit name" changes only the display name; "Change code" moves records.
- **Reports:**
  - attendance per class and per student, CSV export;
  - an anonymous mic/camera block report (60 days);
  - teacher ranking (see [TEACHER_RANKING.md](TEACHER_RANKING.md)).

## Staff meetings (Dec 11)

- **Who can start one:** only a teacher the admin has allowed. Teachers tab → "Allow staff meetings" / "Remove staff meetings" (`Teacher.canStaffMeeting`, needs the Manage teachers privilege). A "Staff meetings" badge shows on allowed teachers. `tests/dec11staff.test.ts`.
- **Start / end (presenter):** a "Staff meeting" card on the teacher dashboard (allowed teachers only). With nothing running: campus checkboxes ("All campuses" or any mix) and "Start staff meeting now". While one runs: its name and campuses ("Staff meeting · For AIRPORTCAMPUS"), the join link (`/join-teacher`, the same for every meeting) with a copy button, Enter meeting and End meeting (with a confirm). No meeting code is shown anywhere (owner's choice, Dec 11).
  - Below that, "Scheduled for you by the admin": each scheduled meeting with its time and campuses and a Start button (disabled while another meeting runs).
  - A meeting is its own `Room` with `staffMeeting=true` and a fresh internal code (`lib/staffMeeting`), never the teacher's permanent class code, so the class link never changes. It has no ClassSession, so it is never a class (no attendance, reports or late flags). Ending uses the normal end path (`POST /api/rooms/<code>/end`).
  - **Schedule fields (Dec 11):** `Room.scheduledAt`, `Room.meetingCampuses` (canonical campus names, empty = all campuses) and `Room.meetingStartedAt`. A meeting is *running* once `meetingStartedAt` is set and until it ends; one running meeting per presenter (Start now re-enters it; starting a scheduled one while another runs is 409). A scheduled meeting is started by a compare-and-set on `meetingStartedAt: null`. A scheduled meeting nobody started is hidden 12 h after its time. Scheduled times on the dashboard are shown in school time (the GET returns `timeZone`).
- **Scheduling (admin, Dec 11 Part B):** Timetable tab → "Staff meetings" card (`components/admin/StaffMeetingSchedule`, Schedule privilege, so admins and sub-admins who manage the timetable). Presenter (only teachers allowed to run staff meetings and not disabled), date and start time (school time; a past time or more than a year ahead is refused, `lib/staffScheduleInput`), optional title (default "Staff meeting"), campuses (All campuses or any mix). The list shows each meeting with presenter, time, campuses and a status: Scheduled, Running, or Not started (its time passed). Until it starts: **Edit** (presenter, time, title, campuses; a new presenter takes over the host seat) and **Cancel** (with a confirm; the room is ENDED, so it leaves the presenter's dashboard and the join list at once). Edit and cancel re-check "not started" inside the write, so a presenter pressing Start at the same moment wins and the admin gets "This meeting has started or was cancelled…". A running meeting is ended from the Live tab.
- **Joining (`/join-teacher`, no code):** name and campus (active campuses); the page then lists that campus's meetings (`GET /api/join-teacher/meetings?campus=`, refreshed every 15 s): running ones first with Join, then meetings scheduled later today, greyed with "Starts at …" (times in the school time zone). The campus is what the teacher declares on this form, nothing else. No password, by the owner's choice: anyone who opens the page can join a running meeting for the campus they pick (`POST /api/join-teacher`, 20 tries a minute per address, `lib/staffJoin`). The server refuses a meeting not for that campus (403) or not yet started (409). Old `/join-teacher/<code>` links redirect to `/join-teacher`.
  - A joiner gets an ordinary seat (role STUDENT, shown as "Name · Campus") and follows the student mic rules: joins muted, the presenter unmutes or unlocks. A class code is refused: only `staffMeeting` rooms.
  - Join stays disabled until the page is interactive: a tap before that sent the plain HTML form (a GET with the name in the address bar).
- **In the meeting:** the classroom page reads `staffMeeting` from the room state and swaps its words (`lib/meetingWords`, `components/classroom/meetingMode`): teacher → presenter, student(s) → teacher(s), class → meeting (e.g. "Presenter is in the room", "Leave meeting"). No attendance button. A joiner who left rejoins through `/join-teacher`.
- **Admin Live tab:** a "Staff meetings" list (presenter, code, number joined, start time) with End meeting, shown only while one runs (started meetings only; scheduled ones that have not started are not listed there) (`GET/POST /api/admin/staff-meetings`, Monitor live privilege). Staff meetings never appear among the classes.
- **Co-presenter (server, Part 5a):** strictly one at a time (`Room.coPresenterId`, set with a compare-and-set so two clicks cannot make two). `POST /api/rooms/<code>/co-presenter` (`lib/coPresenter`): the presenter picks, changes or clears; the co-presenter passes the role on (it leaves them) or steps down. The co-presenter seat always has camera, mic and screen share: every student permission push goes through one place (`pushOne`), which skips this identity, so a page turn, mute-all, mic rule or presenter absence never strips it. The co-presenter may mute / unmute / ask / lock mics (mic rule) and remove people (not the presenter, not themselves); mute-all and the presenter leave them alone ("The co-presenter controls their own mic."). Only the presenter ends the meeting and stops the co-presenter's share. A former co-presenter goes back to a muted ordinary seat with no share. Leaving or being removed ends the role.
- **Co-presenter (screens, Part 5b):** the presenter's Roster has a share-screen icon on each row: "Make … co-presenter" (or "… instead", one at a time), and on the co-presenter's row (tagged "Co-presenter") "Take the co-presenter role back". The co-presenter's page gets a Share button and a Roster (mics, Mute all, Mic settings, Remove, pass the role on, Step down); the teacher-only pin, hands, pen and spotlight are not shown. Their mic is never locked when the presenter steps away.
  - Their share is published from their own page (`toggleCoShare`, the class share profile for now) and the stage turns to the share for everyone: viewers take the co-presenter like the teacher (`isPresenterParticipant`, LiveKit metadata `coPresenter`), and the co-presenter's page lets everyone receive its tracks (StudentMediaPrivacy `openToAll`; without this only the presenter got the share).
  - One share at a time: the co-presenter cannot start while the presenter shares, and the presenter's Share says "… is sharing. Stop their share first". While the co-presenter shares, the presenter sees "… is sharing their screen · Stop their share" (a server mute, their page then stops the share and tells them). Passing or losing the role stops their share.
  - Checked in the browser with a presenter and two joiners: the other joiner received the co-presenter's share at 2560×1440.
- **Quality (Part 6):** the token response carries `staffMeeting`; the page then calls `setStaffMeetingQuality(true)` (`lib/videoQuality`). Presenter and co-presenter camera 720p30 (1.7 Mbps, simulcast 180p/360p); joiner cameras 360p24 (500 kbps) with a 180p layer, so small tiles take the small layer; screen share up to 6 Mbps (slides 24 fps, keeps resolution; video mode 1080p30 at 4.5 Mbps). The server's `low` media profile still wins over all of this. The co-presenter publishes with the presenter's camera settings (SelectivePublisher `presenterQuality`) and shares with the meeting share profile.
- **Everyone sees everyone (Part 6):** every joiner may publish a camera in a staff meeting, whatever the video page or sample (`effectiveStudentSources` with `staffMeeting`, token `meetingCam`, state `camForTeacher`/`canPublishVideo`). Every joiner's page lets everyone receive its tracks (StudentMediaPrivacy `openToAll`), and room state sends every joiner the full list of who is there.
  - **Joiners** (`MeetingGallery`): while nothing is shared the gallery fills the stage with 16:9 tiles (9 a page, 4 on a phone, ‹ › to page); while a screen or the whiteboard is shown it is a draggable Videos panel (4 a page, 2 on a phone). The minimised "Videos" pill still works. Order (`lib/meetingGallery`): presenter, co-presenter, whoever is speaking, yourself, then everyone else by name. Since Dec 14 each tile but your own has a pin: a pinned person keeps a tile first on every page, on this device only (`galleryPage`). Everyone has a tile with camera on or off: a camera-off tile shows the initial and name, with the same controls row (camera state, mic; chat on the presenter's tile, which opens the chat to the presenter). Only the cameras on the current page are received (subject to the data saver, like the spotlight camera); LiveKit's `VideoTrack` lets adaptive stream pick the layer for the tile size.
  - **Presenter** (TeacherPeersFloat): self, then the co-presenter (`firstIdentities`, camera or not), speakers, hands, pins, the camera page, then camera-off joiners by name in any free slots (`afterIdentities`), so a camera-off teacher gets a name tile too. Camera paging counts camera-on joiners only; since Dec 14 camera-off joiners that do not fit are paged with their own ‹ Off › control, as in classes.
- **Chat (owner's rule, Dec 11):** a joiner messages only the presenter or the co-presenter, never another joiner. The joiner's chat has a "To" choice (presenter / co-presenter, only while there is one); the co-presenter's has the presenter and each connected joiner, so they can answer, and a reply arrow on a joiner's message. Chat buttons on tiles: the presenter's and the co-presenter's for joiners; every joiner's for the co-presenter. Server: `POST /messages` with `to: <participantId>` from a joiner is allowed only by `studentDirectAllowed` (lib/meetingChat; "You can message the presenter or the co-presenter only"); these are DIRECT rows, and the sending seat now also reads and receives its own DIRECT messages (`chatAudience`). As in classes, the presenter can read every message in the meeting, including joiner ↔ co-presenter ones. Classes are unchanged (students message the teacher only).
  - Checked in the browser with a presenter and two joiners: order presenter → co-presenter → self → others; a joiner who turned the camera off kept a name tile on every screen; the gallery floated while the co-presenter shared; no page errors.

## Servers

- **Production:** one VM with host networking, using Docker Compose (`docker-compose.yml`).
  - The `tls` profile adds Caddy.
  - `office-convert` is an extra container.
  - Media nodes are optional (`docker-compose.media.yml`, [MULTI-SERVER.md](MULTI-SERVER.md)).
- **Resource profiles** come from `scripts/configure-resources.sh`, up to xlarge (16 OCPU / 48 GB).
- **Upload body caps** are set in **three** places that must agree:
  - the app middleware;
  - `infra/Caddyfile`;
  - `scripts/configure-domain-tls.sh`.
  - Current caps: 1 MiB by default, 8 MiB for board snapshots and imports, 21 MB for chat files, 41 MB for PDF/Office.
- **ICE addresses (Part I):** LiveKit never offers Docker's bridge address (172.17.0.1) to browsers: `rtc.ips.excludes` in the generated `infra/livekit.yaml` (`LIVEKIT_EXCLUDE_IPS`, default `172.17.0.0/16`) and in the media-node template. Before, every offer carried it and browsers tried it first. Takes effect only after `scripts/sync-livekit-keys.sh` and a LiveKit restart on each server (not deployed). TURN on 443 (Part E) and the server size are still waiting on the owner's choice.
- **Server logs (Part J3):** every container logs to the host journal (`logging: driver journald`, tag `egk-<container>`), not json-file. `scripts/configure-log-retention.sh` (run once as root per server, then recreate the containers) keeps 5 days (`LOG_RETENTION_DAYS`), rotates daily and caps the journal at 2 GB (`LOG_MAX_DISK`), which replaces the old per-container size cap (`LOG_MAX_SIZE` / `LOG_MAX_FILES` are gone). It applies to the whole host journal. Why: the logs carry teacher and student names and should not outlive the 5-day connection logs. Not deployed.
- **Backups:** `scripts/backup-db.sh`.
- **Chat retention:** chat is kept 24 h after a class ends.
- **Connection logs (Part J, owner's choices Dec 9: teachers and students, admin page, full admins only):**
  - Every class page (teacher and student) sends small technical events every 20 s and when the page is hidden (`lib/clientLog`, `ClientTelemetry`, `POST /client-log`, table `ClientLog`): device (browser and OS major version, phone or not, cores, memory, screen), network type and speed and online/offline, camera and mic permission state, LiveKit connection state, disconnect reason, reconnecting, ICE state, own connection quality, mic/camera/screen intent ("want") and outcome ("got": published, muted…) and failures (error name), connect failures, rejoin attempts, the Part H screen, the teacher's Part G4 level, page hidden/visible.
  - Never stored: chat, audio, video, page text, names, IP addresses, device IDs or labels, error messages (error class names only). Students are stored by their Student row (`who`); the admin page shows the school ID. Values are flat numbers, booleans or short codes; anything else is dropped on the device and again on the server.
  - Caps: 200 events per person per 10 min on the device (the rest counted as `dropped`), 40 events and 24 KB per post, 12 posts per minute per person.
  - Deleted after 5 days (`CLIENT_LOG_RETENTION_DAYS`, minimum 1) by the retention sweep, which now runs hourly (it was every 6 h).
  - Reading (J2): **Settings → Connection logs** (`/admin/system/connection-logs`, `GET /api/admin/client-logs`), full (system) administrators only: sub-admins never see the card and the API answers 403. Search by school ID, teacher name or email, or class code; people are listed with most problems first; a person's timeline (newest 3,000 events, grouped by class) reads as plain sentences with problems in amber and a "Problems only" filter. Students appear as "Student <school ID>" with grade, division and campus, never by name. The Live view links to the class's logs for full admins.

## Dec 8–9 parts (on `main`)

| Part | What it does |
|---|---|
| A | Admin Live card shows the teacher's link state within ~2 s: connected, background, reconnecting, away, unknown |
| B | Staff login works on awkward devices: timeouts, blocked cookies, in-app browsers, old browsers |
| C | Admin talk is robust: a private talk ends if the admin's connection drops, the admin mic reconnects on its own, and the teacher's own mute is kept |
| D | Teacher drop log in Admin; "Try again" on a failed class load; second-device warning with takeover at sign-in |
| E | TURN over TLS on 443 (opt-in config + docs; not switched on, Dec 10) |
| F | A student page no longer crashes on a hand or draw signal that arrives before the roster |
| G1 | No more track churn: student cameras stay published across page turns (server mute, not grant), phone mics stay published when muted; big sessions rejoin instead of failing a resume; a rejoin keeps the teacher's camera and mute state |
| G2 | Teacher recovers faster: 15 s stuck limit, rejoin waits for LiveKit and reuses the held token, camera parked across the remount, stable LiveKitRoom handlers |
| G3 | Students see the teacher's last frame and a "reconnecting" banner during a teacher drop (teacher pulse `t-pulse`) |
| G4 | Teacher on a slow network: upload trouble lowers then pauses the teacher camera, download trouble pauses student videos, with a notice; back up when the network recovers (reworked Dec 10) |
| G5 | Whiteboard changes made while the teacher is offline are kept and sent when the connection is back |
| H | A student whose connect fails 5 times in a row stops retrying and sees what to try (another network or browser), with Try again |
| I | LiveKit config: Docker's bridge address is no longer offered to browsers (needs a key sync and LiveKit restart on the server) |
| J1 | Connection logs collected from teachers' and students' class pages, kept 5 days (admin page in J2) |
| J2 | Settings → Connection logs: search and per-person timeline, full admins only |
| J3 | Server logs kept 5 days: containers log to the journal, retention script per server (not deployed) |

Server steps to deploy this branch (LiveKit config, log retention, migration, checks, rollback): [DEPLOY-VPS.md → Upgrading an existing server (2026-12-09)](DEPLOY-VPS.md#upgrading-an-existing-server-2026-12-09-parts-aj).

Details: [TEACHER_PRESENCE_MIC_LOCK.md](TEACHER_PRESENCE_MIC_LOCK.md) (A, C, D) and [TURN-443.md](TURN-443.md) (E).
