# E2E click-test checklist

Use two browsers (or normal + incognito). Start from a healthy stack (`GET /api/health` → healthy).

## A. Smoke (curl / load)

- [ ] `curl -s http://localhost:3000/api/health` → `status: healthy`
- [ ] `/`, `/login`, `/join` render (`/register` redirects to `/login`) without console errors
- [ ] Favicon `200`

## B. Teacher auth + room

- [ ] Admin creates the teacher at `/admin`; teacher logs in with the temporary password and must set a new one
- [ ] Dashboard shows name/email; **Create room**
- [ ] Room code + join link appear; **Copy join link** works
- [ ] **Start class** goes straight to `/classroom/CODE` in teacher view, camera OFF
- [ ] Header **Copy invite link** / **Copy code** work; old `/teacher/room/CODE` redirects to the classroom

## C0. School-app join (default)

- [ ] Signed link (`apps/web/scripts/make-join-link.mjs`) for a grade-division with a class open now → straight into that class; roster shows name, roll no, grade-division, **On timetable**
- [ ] Same link opened again → "This link was already used"; link older than its `exp` → "This link has expired"
- [ ] Class later today → countdown, moves on by itself when the class opens; no class → "No class right now" + next class
- [ ] Student of another grade-division cannot enter the class via the teacher's code (`/join/CODE`)
- [ ] `/join/CODE` shows "Join from the school app" (no name form) while `ALLOW_MANUAL_STUDENT_JOIN=false`
- [ ] Join > grace minutes after the start → **Late** badge; admin Attendance shows the student late with connected minutes after leaving

## C. Join as student (no teacher hijack; needs `ALLOW_MANUAL_STUDENT_JOIN=true`)

- [ ] Open join link in **same** profile while teacher-signed-in
- [ ] Banner: signed in as teacher → **Continue as student for this tab**
- [ ] Enter display name → straight into the class (not teacher classroom)
- [ ] Incognito join with another name also enters directly

## D. Entry (no waiting room)

- [ ] A student opening the link enters the class at once, muted; no Admit anywhere for the teacher
- [ ] Teacher **Remove** takes the student out; they can join again from the school app
- [ ] Late student (after start + grace) enters directly and is marked Late

## E. Classroom shell (layout)

- [ ] Fits `100dvh` — no page scroll; dock always visible
- [ ] Top bar: room name, code, sample count, Live badge
- [ ] **Share screen** once → share starts AND compact teacher controls appear
- [ ] Sidebar **Roster | Chat**; under ~1280px, sidebar toggle works (~900px usable)
- [ ] Empty video state shows empty-state card + local preview

## F. Camera / mic

- [ ] Allow camera+mic permissions
- [ ] Local preview mirrors; **Local only** vs **In sample** chip updates with sample
- [ ] Mic off/on via dock; when **Muted by teacher**, mic control disabled + hint
- [ ] Cam off shows avatar/initials fallback

## G. Student-video pages

- [ ] Have more camera-on students in class than the panel's student tiles
- [ ] Only the current page's students (and pinned ones) publish; others send no video
- [ ] Panel header **‹ / ›** turns the page ("2/9"); tiles never change on their own
- [ ] A student on the page turns the camera off → the next student moves up within ~2 s
- [ ] A student who is not on the page unmutes (after the teacher unlocks and asks) → they get the first tile in the videos panel; the page is unchanged

## H. Mute all / unmute / per-student

- [ ] Teacher dock or Roster → **Mute all** → all students muted; cannot self-unmute
- [ ] **Unmute all** restores student mic control
- [ ] Per-student Mute / Unmute in roster

## I. Screen share

- [ ] Teacher **Share screen** → large primary stage; cameras in secondary strip
- [ ] Stop sharing restores grid
- [ ] Student can share; teacher sees large tile

## J. Screen share
- [ ] Teacher: one click Share screen starts share + slim Share bar
- [ ] Teacher-only: students never see the Share bar
- [ ] Video mode: a playing video is smooth for students, share audio audible
- [ ] Chat / roster / hands open from Share bar icons only while sharing
- [ ] Mobile: if getDisplayMedia blocked, HUD shows a clear reason (not silent no-op)
- [ ] Stop share returns stage to idle


## K. Chat

- [ ] Student message → teacher sees **To teacher**; other students do **not**
- [ ] Teacher **Everyone** broadcast → both see **Everyone** badge
- [ ] Teacher DM one student → only that student + teacher (**DM**)
- [ ] Unread badge when Chat tab inactive
- [ ] Refresh keeps history while class live
- [ ] After **End class**, chat POST → 410 / empty history

## L. Leave / end

- [ ] Student **Leave** → home; removed from roster eventually
- [ ] Teacher **End class** confirm → everyone out; join shows ended

## M. Visual QA notes

- [ ] Focus rings visible when tabbing controls
- [ ] Contrast OK on badges/chips
- [ ] No control dock covering video/whiteboard content
