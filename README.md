# Classroom Teacher (Windows)

Desktop app for the teacher of the existing classroom. Students keep using the web app in Chrome or Edge. Nothing here is a second classroom server.

Windows 10 version 2004 (build 19041) and Windows 11. The panels float on the teacher’s desktop. Students must see the pixels underneath those panels, not the panels and not black rectangles.

## Releases

Installers are kept on Google Drive (they are too large for git), one folder per version:
[Classroom Teacher (Windows) releases](https://drive.google.com/drive/folders/1KKhaMfjzuIMMgZ0L92uVd9pnOlcF4M_F).

- 1.3.0 (2026-11-29): [download folder](https://drive.google.com/drive/folders/1VqJAN6dtaiN1i3Z0zfZlshRJDEORCIdr) (`ClassroomTeacher-setup.exe`, `ClassroomTeacher-portable.exe`); what changed, checksums and what was checked in [docs/RELEASE-1.3.0.md](docs/RELEASE-1.3.0.md).
- 1.2.0 (2026-10-29): [download folder](https://drive.google.com/drive/folders/1zmeWA7jgFsCE1sedvVYih5oa1Mop8HF9) (`ClassroomTeacher-setup.exe`, `ClassroomTeacher-portable.exe`); changes, checksums and what was tested in [docs/RELEASE-1.2.0.md](docs/RELEASE-1.2.0.md).
- 1.1.0 (2026-10-28): [download folder](https://drive.google.com/drive/folders/1ZswNbO4COxPLH1-fV9sr_awfyOyC5dIm) (`ClassroomTeacher-setup.exe`, `ClassroomTeacher-portable.exe`); changes, checksums and what was tested in [docs/RELEASE-1.1.0.md](docs/RELEASE-1.1.0.md).

## Layout

```
windows/
  electron-builder.yml    NSIS + portable, output in release/, then copied to dist/
  native/
    affinity-helper.c     Win32 helper: Windows.Graphics.Capture, DwmFlush, click-through
    helper.manifest       Win10/11 supportedOS, maxversiontested 10.0.19041.0
    helper.rc             embeds that manifest (RT_MANIFEST)
    affinity-helper.exe   mingw build of the helper
  src/main/               Electron main: windows, cookie jar, helper, WGC pump
  src/preload/            contextBridge (no node in the renderer)
  src/renderer/           React panels and the class session
    engine.ts             login, dashboard (campus → grade → divisions), in-class stage
    teacherViews.tsx      roster and chat, same as the website (main window and panels)
    toolbar.tsx           floating share controls (the website's share HUD)
    tools.tsx             annotation tool panel (own capture-excluded window)
    panel.tsx             chat, roster, devices windows
    videos.tsx            2/4/6 tiles
    annotate.ts           transparent overlay: vector strokes on the shared monitor
    captureTest.tsx       local preview of what a share would contain
    classSession.ts       LiveKit publish + the same HTTP API as the website
  src/shared/             pure logic, unit-tested on Linux
  src/shared/web/         byte copies of the website's lib modules (scripts/sync-web.mjs)
  tests/                  node:test
  scripts/build-helper.sh mingw cross-compile
  scripts/build-win.sh    helper, bundle, electron-builder, copy into dist/
  scripts/bundle.mjs      esbuild (React JSX automatic)
  dist/                   main.js plus ClassroomTeacher-setup.exe and ClassroomTeacher-portable.exe
  release/                electron-builder output (same two exes, plus win-unpacked)
```

`e2e-sim/` and `ux-review/` are earlier live-class reports. They are not part of the installer.

## Run and build

```
cd /workspace/windows
npm ci
npm test
npm run typecheck
bash scripts/build-helper.sh
npm run build
npm start
```

`npm run dist:win` (or `bash scripts/build-win.sh`) needs Wine. It writes `release/ClassroomTeacher-setup.exe` and `release/ClassroomTeacher-portable.exe`, then copies both into `dist/`. electron-builder’s output directory is `release/`, not `dist/`, because `package.json` `"main"` is `dist/main.js` and a clean of `dist/` would delete the bundle. The app is not code-signed. `signAndEditExecutable` stays on so the exe receives the icon and version resource. `forceCodeSigning` stays off because there is no certificate. Wine’s rcedit exits with “Unable to commit changes” on this host, so the build script puts a `wine` shim first on `PATH` for that one call and applies the same edit with the `resedit` library. NSIS still runs under real Wine. On a Windows PC, rcedit itself is used and the shim is not involved. Without a system Wine or mingw (1.3.0 was built that way): `pip install ziglang` lets `build-helper.sh` compile the helper with zig, and `WINE_BIN=/path/to/wine` points the build at a portable WoW64 Wine (e.g. a Kron4ek `wine-10.0-amd64-wow64` build) with its own `WINEPREFIX`. `share-sidecar.exe` needs `cargo-xwin` (it downloads the Microsoft C++ SDK); without it the build skips the sidecar and the app publishes the share from Electron.

## Windows and capture

Every opaque classroom window is excluded from capture: the control panel, the main window, roster, messages, devices, the video panel, and the capture-test window. After each BrowserWindow exists, the main process calls `setContentProtection(true)` and checks `isContentProtected()`. Electron runs `SetWindowDisplayAffinity` in this process, which is required: a helper EXE cannot set affinity on an HWND it does not own. The annotation overlay is not protected, so drawings stay in the picture. The region picker is a transparent full-monitor window and is not protected either: excluding a layered window composites as a black rectangle, and the picker closes before the share starts. Capture waits for a desktop composition (`DwmFlush`) after protection is enabled, because the change applies on the next composed frame. The helper executable is only Windows.Graphics.Capture, that flush, and overlay click-through. It does not call `SetWindowDisplayAffinity`.

The toolbar and the other panels are opaque. On Windows 10, a layered or transparent window that is excluded from capture is still composited as a black rectangle, in DXGI and in Windows.Graphics.Capture.

Screen video is the helper’s own Windows.Graphics.Capture of the whole monitor, through `IGraphicsCaptureItemInterop::CreateForMonitor`, a `Direct3D11CaptureFramePool`, and a `GraphicsCaptureSession`. Choosing a window captures the monitor that contains that window, so the annotation overlay is in the frame. Affinity is set first, then `DwmFlush` and a short sleep, then `StartCapture`. The frame pool is created at the published size (at most 1920×1080), which scales on the GPU. If a texture comes back a different size, the helper scales it with the D3D11 video processor and otherwise falls back to a CPU scale. Each frame is read back once and swizzled from BGRA to tightly packed RGBA. The publisher writes those bytes into a `VideoFrame` (`MediaStreamTrackGenerator`) so Chromium encodes them for WebRTC; a canvas is used only when that API is missing. `getDisplayMedia` is not the video path. If Graphics Capture does not start, the share is refused. Nothing is published, and no canvas paints the panels black.

The earlier package did the opposite when WGC failed: it cleared affinity and painted the toolbar and the video panel black into a Chromium capture. That is the black boxes seen on the real Windows 10 PC. This build has no such fallback. `src/renderer/maskTrack.ts` is gone.

System audio is optional and only starts from the Share click. The Chromium video track that comes with that request is stopped and is not published.

## Capture

Share does not wait on an in-app capture test. Sign-in and the timetable no longer offer one. Exclusion of the classroom windows was checked on a Windows desktop: the control panel was absent from the frame, the pixels under it matched, and a red arrow on the unprotected overlay was in the picture. The published share is one 1280×720 stream at 8 fps and about 700 kbps. There is no second simulcast encode. Video mode (the Video button, as on the website) raises the capture to 30 fps and 1.5 Mbps with the `motion` content hint and `maintain-framerate`; it turns on by itself after about 4 s of a full-rate screen (a playing video) and off after 10 s of a quiet one, until the teacher presses Video. Pressing it on also tries to add system (loopback) audio. The teacher camera is 640×360 at 15 fps, with one 320×180 layer for small student screens.

## Shared with the website

`scripts/sync-web.mjs` copies the website's pure modules listed in its `WEB_MODULES` (poll policy, search, video quality and media profile, drawing, whiteboard, realtime packet rules, class finish, time format and more) from `../classroom/apps/web/src/lib` into `src/shared/web/`, and turns the website's `Icons.tsx` into `src/shared/web/icons.ts`. `tests/webSync.test.ts` checks every one of them and fails when a copy drifts; the `Windows teacher app` GitHub workflow runs it against classroom `main` on every push to this branch. Poll intervals (state, chat, waiting), roster / chat search, the share encodings for Video mode and the student-drawing packets therefore come from the same source as the website. Run `node scripts/sync-web.mjs` after changing those web files.

## UI

Look, labels and icons follow the website (same palette, the website's SVG icons, the same words). The dashboard is the website's teacher dashboard: Signed in as, Class live / Rejoin live class, Today (status badges Live, Open now, Opens …, Ended · can reopen, Held / Not held, Covered by …), Coming up, and the ad-hoc class: Grade, then any mix of the campuses assigned for it, then division checkboxes `grade-label` plus "All divisions of grade X" (free-text extra divisions only before Grades & divisions is set up). The request body is the website's (`kind: 'adhoc', campus, campuses, grade, divisions, allDivisions, subject`). There is no camera-count choice at start. **Start with Windows** (top right) opens the app minimised at sign-in; while signed in and not in a class, a notification pops up 5 minutes before each of your timetabled classes.

There is no waiting room (Nov 28): students enter on their own.

The meeting screen: a dark stage that fills with up to 6 tiles (you + 5), with the camera count and ‹ n/m › page arrows above it; Roster and Chat beside it; and a bottom bar of round controls (mic, camera, devices, share, whiteboard, chat, roster, Mute all, and one Leave button with Leave class / End class for everyone). A raised-hands strip shows the first hand with Let … speak, Lower and Roster. The roster and chat are the same React views as the floating windows and the website: Mute all, "Search name or SID…", rows with a numbered raised-hand badge, avatar, name with its chips underneath (focus, Reconnecting, Late), then the icon buttons: mic (locked / allowed / live; allowing needs the student's camera on), pin, lower hand, annotate pen (whiteboard only; students cannot ask), spotlight star, and Remove (two clicks) last. Chat has the raised-hands strip, "Search students (name / SID) or messages…" (Enter with one match opens a DM), times, Reply, "To" with `Name · SID`, Back to Everyone and "Private message to X…".

Starting a share opens the floating share controls, laid out like the website's share HUD: Live · mic · camera · microphone/camera settings · student videos · Video · Eco · computer sound | chat · roster (raised-hand count and fullscreen alerts as badges) · Annotate | Stop. It snaps to the work-area edges. With one monitor the class window is minimised; with two, it stays open on the monitor that is not shared and goes back where it was when the share stops. Stopping the share closes the panels and the annotation overlay and brings the class window back, where Leave / End are.

Student videos page like the website (the server's lib/videoPages: pins first, then a page in roster order; nothing rotates on its own). While sharing or on the whiteboard they float in their own capture-excluded window with ‹ n/m ›, one 2 → 4 → 6 button and Close; the server samples only as many cameras as are on screen. Camera frames are read with `MediaStreamTrackProcessor` into an `OffscreenCanvas` and painted straight into that window's canvases at 15 fps (JPEG over IPC only as a fallback); see REPORT.md "Frozen student tiles". The camera and microphone buttons publish on the first press and unpublish on the next. Camera and microphone share one stream name (`av`) and the camera is delayed by the noise removal's own delay, so students' browsers keep them in lip sync (server LiveKit `room.sync_streams: true`).

While sharing, a still of the shared monitor is checked every 4 s and uploaded when it changed (at most every 10 s) for students in the **Audio** data-saver mode (web lib/slideSnapshot); Windows leaves the classroom windows out of it.

Annotate does not freeze the share. Annotate on the share toolbar starts and stops it; the tools are in their own small window, "Annotation tools", with drawing tools only (pen, highlighter, line, arrow, rectangle, ellipse, text, laser, eraser, undo / redo, clear, colour swatches and picker, thickness 1–12, a Drawing / Click-through switch and the dock direction). No button is on both bars. It sits under the share controls, remembers where it was dragged, and is capture-excluded like the toolbar. Students draw only on the whiteboard (server rule, Nov 26), not on a shared screen. Sharing a screen opens a second, frameless, transparent window over that monitor; marks are vector shapes on it, so they are in the monitor capture. The laser is a temporary glow and is not stored. With Drawing off, the overlay is click-through (`setIgnoreMouseEvents` and `WS_EX_TRANSPARENT`) so the application underneath still receives mouse and keyboard. Marks are only in the video. A window choice shares that window's monitor, so the overlay is part of the captured frame.

The whiteboard is the website's board (long page, no zoom, clear cursors, picture and PDF import through the class's `/whiteboard/asset` uploads). Its meeting bar is mic, camera, chat, roster, student videos and Stop whiteboard.

While a class is open the PC and screen stay awake, and the taskbar button flashes with a red dot for raised hands, messages and fullscreen alerts while the class window is in the background.

## Signaling server

Items 12–14 of the screen-share requirement are: WebRTC to the students, WebSocket signaling, and STUN/TURN. LiveKit is already that system. It is a selective-forwarding unit. Clients speak its WebSocket signaling protocol. It bundles STUN and TURN on the same RTC ports, so a separate TURN deployment is not required. The Windows app joins with the token from `POST /api/rooms/:code/token` and publishes with `livekit-client`. Web students subscribe to the teacher’s screen track through the same room. No second signaling process is started.

Where it is configured (read-only, not copied into this app):

- `/workspace/classroom/infra/livekit.example.yaml` is the template: API port 7880, RTC TCP 7881, UDP 50000–50100, Redis at `127.0.0.1:6379`, `room.auto_create`, and a webhook URL.
- `/workspace/classroom/infra/livekit.yaml` is generated from the server `.env` by `scripts/sync-livekit-keys.sh`. It holds the real API secret. Do not print it, commit it, or paste it into this tree.
- The web app reads `LIVEKIT_URL`, `LIVEKIT_API_KEY`, and `LIVEKIT_API_SECRET`. Tokens are minted in `apps/web/src/lib/livekit.ts`. Room events hit `POST /api/livekit/webhook` (CSRF-exempt, signed by LiveKit). That webhook is what force-mutes students while no teacher is connected.

The public classroom the app defaults to is `https://13-201-89-150.sslip.io`. The teacher can type another origin on the sign-in screen. The LiveKit WebSocket URL is whatever that server returns with the token.

## Security, sessions and updates

- Every window loads `app://classroom/…`. Navigation anywhere else is refused, pop-ups are limited to the app's own windows, the preload exposes the bridge only on those pages, and every IPC handler checks that its sender is one of them. Camera, microphone and notification permissions are granted to them only.
- The session cookie is stored encrypted with Windows DPAPI (Electron `safeStorage`). Changing the server address forgets it: a cookie is only ever sent to the server that issued it.
- Teacher sessions slide on the server (24 h without use). The app renews its session every 30 minutes and after the PC wakes.
- Global shortcuts are only registered while a class is open: Ctrl+Alt+Shift+M (microphone), Ctrl+Alt+Shift+V (camera), Ctrl+Alt+Shift+S (stop sharing). The old Ctrl+Shift+M / V / S defaults took paste-as-plain-text and Save as from the apps a teacher shares; untouched old defaults are moved to the new ones on start.
- Updates: the app is not code-signed and has no auto-updater. The school server advertises the current build with `WINDOWS_APP_LATEST`, `WINDOWS_APP_MINIMUM` and `WINDOWS_APP_URL` (`GET /api/desktop/windows`); the dashboard shows "available" or "required" with a Download button. Set a code-signing certificate with electron-builder's `CSC_LINK` / `CSC_KEY_PASSWORD` to sign builds.
- A school build can bake in its server address: `CLASSROOM_DEFAULT_SERVER=https://classes.example.org npm run build`.

## Tests

`npm test` runs the Linux unit tests (capture plan, tile size, chat reply, pixel diff, annotation coordinates at 100/125/150/175/200 percent and on a mixed-DPI monitor pair, undo/redo, remote pixels, roster, desktop extras, class logic). `npm run typecheck` is `tsc --noEmit`. Capture exclusion itself cannot be proven under Wine. `TESTING.md` is the procedure for a real Windows 10 or Windows 11 PC. `REPORT.md` says what this machine actually checked.
