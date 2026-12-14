# Regression guards

These are the things that already work and must keep working. Each item here broke at least once, or sits next to something that did.

Run the checks in the sections your change touches **before** asking to merge to `main`. A unit test passing is not enough for UI, media or device behaviour; run them in a browser.

## Always, for every change

- [ ] `cd apps/web && npm test && npm run typecheck && npm run lint`.
- [ ] `npm run build` if you touched imports or anything a client component imports.
  - `ff908d3`: `node:crypto` leaked into the browser bundle and broke the production image.
- [ ] `docs/CURRENT_STATE.md` is updated. If you reversed a feature, add a row to `docs/DECISIONS.md`.

## Code traps that already bit us

| Trap | What happened | Guard |
|---|---|---|
| **Tailwind class names built at run time** | `048b8c1`: `roster-icon-btn-${tone}` was missing from the production CSS, so every roster icon lost its colour (dev looked fine) | Write every class name out in full. Check in a **production build**, not only `next dev`. |
| **New upload or body route** | `992ddb3`: picture upload got 415 because the CSRF guard allowed JSON only. `c60e9fb`: the PDF server fallback was refused by CSRF and the 1 MiB cap. | A new non-JSON route needs three things: a CSRF allowance (same-origin, Origin required); the body cap in the middleware; the body cap in **both** `infra/Caddyfile` and `scripts/configure-domain-tls.sh`. |
| **Changing the data model** | `b8ee78f`: divisions became per-campus (Dec 3), but the timetable checks still required every division on every campus, so "all campuses" offered no divisions | `git grep` every reader of the field: API checks, forms, filters, the join form, timetable, reports |
| **Focus and pointer handling** | `5d65934`: whiteboard text box blurred empty right after opening, so typing did nothing | After a change to whiteboard or pointer handling, type text on the board and confirm a student sees it |
| **Class state fields** | `e694ba5`: `spotlight` → `spotlights` broke the native apps' reading | A renamed or removed `/state` field or data topic goes into PROTOCOL.md under compatibility |
| **React dev double mount** | Dec 8 Part D: duplicate "reload" drops | Effects that send something once need a dedupe key |
| **Unpublish / republish to pause media** | Dec 8: every page turn and phone mute published a new track; the teacher's session description passed 2 MiB and resumes failed (Part G) | Pause or mute a published track; never take a source out of a grant for page or sample changes. The resume guard measures description bytes, not only m-lines. `tests/dec9churn.test.ts`, `tests/dec10resume.test.ts` |
| **Class view remount on rejoin** | Dec 8–9: after a rejoin the teacher's camera came back off and a self-muted teacher came back unmuted | Media choices live in `lib/mediaChoice` (a student's mic always returns off). Test a forced rejoin in a browser. |
| **Inline `onError` on `LiveKitRoom`** | Dec 9 Part G2: `onError` is in the library's connect-effect deps; a new function each render called `room.connect()` again and restarted a dropped Room behind the rejoin | Keep `onError`/`onConnected` stable (`useCallback`). `tests/dec9continuity.test.ts` |
| **Testing a network drop with `setOffline`** | Dec 9: Playwright's offline mode does not cut WebRTC, so the "drop" never reached the students | Cut the teacher's traffic for real (e.g. run the teacher browser as its own Linux user and drop that user's packets with iptables) |
| **Compose files on a TURN-443 server** | Dec 9 Part E: the layer4 Caddy comes from an overlay. Started with `-f docker-compose.yml` alone, the stock Caddy cannot read the layer4 Caddyfile and the site goes down | The configure scripts write `COMPOSE_FILE` into `.env`; docs and scripts use plain `docker compose …`. A Caddyfile or LiveKit config change on such a server: run `./scripts/check-turn443.sh` (all PASS). `tests/deployConfig.test.ts` |
| **Browser translation** | Dec 9: Android Chrome translate swapped React's text nodes; the class page crashed with `NotFoundError: removeChild` | Keep the class page's no-translate marks (`app/classroom/[code]/layout.tsx`, `NoTranslate`). `tests/dec10notranslate.test.ts` |
| **Live room status** | Dec 8 Part D: live rooms are `WAITING`, not `LIVE` | Filter live rooms with `status: { not: 'ENDED' }` |

## Per device

Playwright device emulation is the minimum. A real iPad or phone is better for anything touching fullscreen, Pencil, audio routing or the keyboard.

### iPad (Safari) — the most fragile

Lesson: `d9aa9a0` (desktop fullscreen enforcement) broke iPad teaching.

- [ ] Teacher can type everywhere: chat, whiteboard text, login. No "Typing is not allowed in full-screen websites".
- [ ] Teacher is only *asked* about fullscreen, never forced.
- [ ] Students: tapping a text field leaves fullscreen for typing. The next tap goes back in, with no "left fullscreen" alert.
- [ ] Pencil on the whiteboard: no text selection, no Copy/Translate callout, no blue handles.
- [ ] Swiping the roster or chat to its end doesn't scroll the page.
- [ ] PDF import works.
- [ ] Mic and speaker: call audio while the mic is open, loudspeaker when it's closed.
- [ ] Camera and mic open only while the page is visible (iOS rule).
- [ ] The "Chrome on iPad" blocked-permission steps say Settings → Chrome, not Safari's aA menu.

### iPhone / Android phone (students; teachers rarely)

- [ ] Portrait: the control row sits at the bottom, and the lower-left status row and class-info open upward, inside the screen.
- [ ] Landscape: the control rail fits. Whiteboard and meeting bars show "More tools" when they're too long. Submenus stay on screen.
- [ ] Chat can be resized and doesn't cover the status row.
- [ ] Camera picker offers Front / Back. The back camera is not mirrored.
- [ ] YouTube: "Tap for sound" appears when the browser blocks autoplay.
- [ ] Admin pages: tabs wrap, and tables don't widen the page sideways (Safari).

### Desktop Chrome / Edge (main teacher platform)

- [ ] Share a tab, a window and the entire screen:
  - the toolbar window opens always on top;
  - Videos, Chat and Roster open inside it and grow it;
  - the class-home toolbar is locked;
  - Stop returns to the class tab.
- [ ] Share a tab with Chrome's real picker (no `--use-fake-ui-for-media-stream`), once picking fast and once waiting 30 s or more: the shared tab comes to the front and the share toolbar opens on top of it.
- [ ] Entire-screen share: students' picture freezes while the teacher is in the class tab.
- [ ] Teacher mic and camera on/off work from the share toolbar while the class tab is hidden.
- [ ] Unmute is instant: the first word is not cut off.
- [ ] Roster icon colours are visible in a **production build**.
- [ ] Floating panels open fully on screen, not on top of each other, at 1366×768 and 1024×600.

### Safari / Firefox desktop

- [ ] Screen share shows the "use Chrome/Edge" message; the whiteboard works.
- [ ] Late joiners see the board (fflate fallback for older Safari).

## Behaviour checks (any device)

- [ ] **Mic privacy:**
  - a student's mic is never switched on by anyone but the student;
  - students are muted while the teacher is away;
  - the default mic rule is "only the teacher".
- [ ] **Admission:**
  - a student enters with no Admit step;
  - Remove → "Join again" → back in;
  - Leave → come back → straight in.
- [ ] **Attendance:** a student who never connected is absent.
- [ ] **Empty room (Dec 10):** start a class with no students, then close the teacher's tab without pressing Leave. Within ~25 s the admin's Live card shows "Room empty — teacher dropped" with End class. A few minutes later the class is still listed (never auto-ended). End asks for confirmation.
- [ ] **Mic blocked (Dec 10):** on a phone, block the microphone for the class site in the browser, then join as a student. Within a few seconds the teacher's roster shows "Mic blocked" on that student. Allow the mic again in the browser: the chip goes away. The student's notice lists numbered steps that match the browser (Samsung Internet gets its own).
- [ ] **Whiteboard:**
  - a late joiner sees the board;
  - PDF and Office import add pages;
  - Pause → Resume keeps the board;
  - typed text reaches students live.
- [ ] **Lip sync:** camera and mic share stream `av`. LiveKit config has `room.sync_streams: true`.
- [ ] **Teacher drop (Part G):** take the teacher's network away for ~10 s and ~35 s. The teacher comes back with the same camera and mic state (muted stays muted), and the students see the teacher's video again.
- [ ] **Teacher hold (Part G3):** while the teacher's network is cut, a student sees the teacher's last frame and the amber banner within ~3 s; it clears when the teacher's video plays again. The teacher pressing Leave shows no banner.
- [ ] **Teacher slow network (Part G4):** throttle the teacher's upload for a minute with a real limit (a router or hotspot bandwidth limit, or `tc` on Linux; DevTools throttling does not affect WebRTC). The teacher sees the amber notice ("your camera is sent at low quality", student videos keep playing) and steps down; voice stays clear; students keep hearing the teacher and seeing the board or share. Remove the throttle: within ~2 min the notice turns to "Your internet is better" and the camera comes back. With the camera on and a good network, no notice appears for a whole class (Dec 10: LiveKit's "poor" rating no longer counts).
- [ ] **Board offline (Part G5):** with the whiteboard open, cut the teacher's network for ~40 s and draw during the cut. The board shows the amber offline chip; after the network returns every stroke appears on the students' boards within a few seconds.
- [ ] **Student retry cap (Part H):** block LiveKit for one student only (firewall rule or a network that blocks it) and open the join link. After 5 failed tries (~1.5–3 min) the "We can't connect you" screen shows and no more tries are made. Unblock and press Try again: the student joins.
- [ ] **Connection logs (Part J):** join as a teacher and a student, turn the camera on and off, then open Settings → Connection logs as a full admin and search the class code: both people are listed and their timelines show device, network, permission, connection, quality and camera asked/started lines, with no student names or chat text. A sub-admin (even with every permission) sees no Connection logs card and the API answers 403.
- [ ] **No track churn (Part G):** with 8 student cameras, turn the video pages 15+ times: LiveKit shows one camera track per student, not a new one per turn.

## Full run

Use `apps/web/scripts/e2e/full-class.mjs` on the local stack. It covers admin, teacher and three students: audio/video, share, whiteboard, PDF, Remove and rejoin, End and attendance.

Run it before any merge that touches the classroom. Update it when the UI it drives changes.
