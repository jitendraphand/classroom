# Decision log

These are features that were added and then changed, reversed or removed. Each row records what was tried, why it changed, and where it stands now.

**Rule for every session:** do not bring back anything in the "Removed / reversed" column unless the owner asks for it. If a request seems to need it, ask first and point to this row.

Commit hashes are on `main`.

## Reversed or removed

| Topic | What was tried (commits) | Why it changed | Where it stands now |
|---|---|---|---|
| **Share toolbar opened before the picker** | The toolbar (Document PiP) was opened on the Share click, before Chrome's picker, to use the click's activation. A first fix (`40853e3`) opened it after the picker only if the pick took under 5 s, then `07066bb` dropped that limit (Dec 14) | Opening it first blurred the class tab, so Chrome ignored `focus-captured-surface` and the class tab stayed in front. In real-picker tests the picker's Share click gives fresh activation, so a slow pick works too | The toolbar always opens after the picker, and the shared tab comes to the front with the toolbar on top. `?shareOrder=before` exists only for testing |
| **Teacher full screen** | `d9aa9a0` enforced (Nov 25) → `f3783b1` off on iPad → `8fe0713` back on iPad, leaving only while typing → `8322880` no enforcement anywhere (Nov 27) → `3ec6f0e` ask each time (Dec 1) → asked once per class in the tab (Dec 14, branch `claude/classroom-fixes-dec14`) | iPadOS Safari refuses typing in fullscreen (Pencil handwriting too), and swipes left it. Enforcement got in teachers' way. Dec 13 live test: "each time" also meant after every rejoin, so the question covered the stage again after each reconnect. | The teacher is asked "Full screen / Not now" when a class opens, once per class in that tab (`lib/fullscreenAsk`, kept 4 h); nothing is enforced. Students keep their own rules (`useStudentFocus`, including the iPad typing guard). |
| **Waiting room / Admit** | Nov 7 denial and readmission → `56f8bf4` direct entry → `f5eb37c` removed (Nov 26) | Students got stuck in the lobby, and teachers had to admit hundreds | Everyone enters on arrival, muted. Remove is a kick, and the student can rejoin. The AI teacher still has a dead `admit` call. |
| **Class-size limit** | `0857501` (Nov 7) → `75b12a7` removed (Nov 26) | No real need; it blocked students | No limit. The `maxStudentsPerClass` column remains but is ignored. |
| **Foundation** (Science/Sports/…) | `7853ab2`, `083654b` (Nov 25) → `f6b1a2a` removed (Nov 27) → `cc63f9d` divisions belong to campuses (Dec 3) | Foundation was a division by another name | Campus → grade → division from the admin's master lists. `foundation` is still accepted from old links. |
| **Annotation on screen share** | `cf38415` teacher pad on entire-screen share (Nov 7) → `39d4e65` removed (Nov 26) | Complex, and unreliable across surfaces | No annotation on any share. Annotation exists on the whiteboard only. |
| **Students asking to draw** | Draw request button and chips → `f6b1a2a` removed | The teacher wanted control | The teacher grants a pen per student from the roster |
| **Pen pressure** | `0872594` (Oct 28) → `f3783b1` removed (Nov 27) | Uneven lines on iPad and Pencil | Even-width strokes. An old `pr` field is dropped on read. |
| **Teacher whiteboard zoom / Pan tool** | Removed in `f6b1a2a` (zoom) and `405b9c3` (Pan) | Teachers got lost on the board | The board only scrolls. Students keep their own zoom. |
| **Speaking pop-up** | `31e4e6c` (Nov 25) → `405b9c3` removed (Dec 1) | It covered the stage | A speaking student gets the first tile in the videos panel, with a mic badge |
| **Camera needed to speak** | `31e4e6c` camera-gated unmute → `ee40628` (Dec 1) | Too strict for students without cameras | Three mic rules; the default is "only the teacher" |
| **Remote unmute of students** | Older "Unmute" and "Allow all to unmute" | Privacy | Never switched on remotely: the teacher unlocks and asks, and the student decides (`e0cd3ad`, `c15f37d`) |
| **Ask to speak button** | → `0682466` removed (Nov 22) | It duplicated Raise hand | Raise hand only |
| **Random video rotation, speaker pin** | 8 s shuffle → `d49e96f` pages → `59697b9` pin path removed | Unpredictable, and caused server chatter | Deterministic pages. The teacher turns pages with ‹ / ›. |
| **Student data saver button** | Added with the audit `6132732` → `65fce23` removed (Dec 6) | Students got stuck in Low or Audio | Automatic only (network hints, hidden page). Old saved choices are discarded. |
| **Mini / collapsed share toolbar** | `39d4e65` mini toolbar → `12cffdd` removed (Dec 1) | Confusing; Chrome's share bar showed on pop-ups | One full always-on-top window with Videos, Chat and Roster panels inside |
| **Separate share pop-up windows** | Chat, roster and videos as Chrome pop-ups → `12cffdd` | Chrome's "Stop sharing" bar appeared on each | Panels inside the PiP window |
| **Sharing from Safari/Firefox** | In-page share sheet → `0641047` blocked | No always-on-top window there, so the teacher lost control | Clear message; the whiteboard still works |
| **PDF import path** | Browser → server (`e0cd3ad`) → `c60e9fb` browser first again | The server fallback was unreachable (CSRF and body caps), and the browser is usually fine | Browser → browser at lower resolution → server |
| **Native-app compatibility** | Every web change kept the Windows and Android apps working → `59697b9` dropped (Nov 26) | Speed: the web is finished first, then the apps follow | Apps on hold. Breaking fields are noted in PROTOCOL.md (e.g. `spotlight` → `spotlights`). |
| **Video-count choice at class start** | → removed `f5e0da5` | The 2/4/6 button already sets it | No question at start |
| **Student camera held by the LiveKit grant** | Sample/page changes took CAMERA out of the student's `canPublishSources` (Nov "SFU grant enforces") → Dec 9 Part G | livekit-client unpublishes a track when its source leaves the grant, and re-granting publishes a new track. Dec 8: ~3,600 camera republishes; the teacher's resume message grew past LiveKit's 2 MiB limit (12 of 50 teacher drops). | CAMERA stays in every student grant. Off-page cameras are held by a server mute and the client pauses its upstream; the publication is reused. Mic privacy is still enforced by the grant. Phones keep a muted mic published with the device released. |
| **A rejoin always fetches a fresh token first** | Run-4 rejoin (`/token`, then remount) → Dec 9 Part G2 for teachers | After a real 60 s cut the token request sat behind TCP back-off and the per-host limit; the class came back 12–30 s after the network, sometimes not at all | Teacher: wait until LiveKit answers, reconnect with the held token (≥2 min left), fetch a new token in the background. Students unchanged. Edge: a teacher who signed in on a second device during the cut may bounce that device once; the old tab then gets 401 from `/token` and stops. |
| **Teacher step-down: one ladder starting with student videos, LiveKit "poor" as a trigger** | Dec 9 Part G4 → Dec 10 | Dec 9 production: teachers stepped down 56% of class time; 85% of step-downs had no loss or high RTT behind them. LiveKit rated teachers "poor" 45% of the time with the camera on and 3% with it off (it rates the camera's layers, not the link). Pausing student videos does not help an upload problem. | Two tracks: upload trouble → teacher camera low, then paused; download loss → student videos paused. LiveKit's rating not used; a bandwidth-limited camera counts after 15 s without a break; 10 s of trouble per step. |
| **Empty class after the teacher drops** | Considered Dec 10: auto-end after N minutes empty | A teacher on a bad network may come back; ending is final for everyone | The owner chose "Admin decides": the admin's Live card shows "Room empty — teacher dropped" with End class. Never auto-end without the owner asking. |
| **Staff meeting code for joiners** | Dec 11 Parts 1–6: joiners typed the meeting code, or used `/join-teacher/<code>` | Owner: no code at all; a teacher enters name and campus and picks from the meetings for that campus. Meetings can be scheduled for chosen campuses | `/join-teacher` lists running meetings (and later-today ones greyed) for the chosen campus; old code links redirect there. Do not bring the code field back without the owner asking |
| **Minimise for chat/roster** | → `9d9feb7` close-only | Panels got lost | Close button only; reopen from the toolbar |

## Kept on purpose (don't "fix" these)

- **No recording.** This is by design (privacy).
- **Students message the teacher only;** there is no student-to-student chat.
- **The temporary join form exists** until the school app signs its links (`ALLOW_NAME_JOIN`). Production prints a start-up warning about it.
- **`maxStudentsPerClass` stays in the DB.** There are no destructive migrations.
- **Observer admins are hidden.** They are never counted in attendance and never in the roster.

## How to add to this log

When a change reverses or removes something, add a row in the same commit, giving:
- the old commit(s);
- the reason (user feedback number, device, measurement);
- the new behaviour.
