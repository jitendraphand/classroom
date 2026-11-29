# Classroom Teacher 1.3.0 (Windows)

Built 2026-11-29 from the `windows` branch, synced with classroom `main` at eaec11d. Unsigned (no
code-signing certificate), like earlier builds: Windows SmartScreen asks once ("More info" → "Run anyway").

| File | Size | SHA-256 |
| --- | --- | --- |
| `ClassroomTeacher-setup.exe` (installer) | 102,032,784 bytes | `bdd8efe168c550470e41e3379d990136df710779efc31610cdf3b3f75e287d79` |
| `ClassroomTeacher-portable.exe` | 101,823,756 bytes | `436e6428308ff08d6f4d7acbc656e8f4fdbcef864a15e7612bbc31f2273d70a1` |

Download: [Google Drive, 1.3.0 folder](https://drive.google.com/drive/folders/1VqJAN6dtaiN1i3Z0zfZlshRJDEORCIdr).

Check a download in PowerShell: `Get-FileHash .\ClassroomTeacher-setup.exe -Algorithm SHA256`.
Set the school server's `WINDOWS_APP_URL` to that folder and `WINDOWS_APP_LATEST=1.3.0`.

## Same as the website now (server changes since Nov 25)

- No waiting room: students enter on their own. No Admit buttons, no Waiting room / Direct entry switch.
- Roster rows as on the website: numbered raised-hand badge, name with its status chips underneath,
  three-state mic (locked / allowed / live; a student is only allowed to unmute with the camera on),
  pin, lower hand, annotate pen (whiteboard only, the teacher's choice: students cannot ask),
  spotlight star, and **Remove** last (two clicks).
- Student videos page instead of rotating every 8 s: ‹ n/m › on the class home and in the floating
  window. The class home fills with up to 6 tiles; the floating window has one 2 → 4 → 6 button and
  Close (no minimise). The server samples only the cameras on screen.
- One **Leave** button with Leave class / End class for everyone. "People" is now "Roster".
- Raised hands strip on the class window: Let … speak, Lower, Roster.
- Ad-hoc class: grade, then any mix of the campuses assigned for it, then divisions. No
  "student cameras" choice at start.
- Lip sync: camera and mic go out as one stream, and the camera waits for the noise removal, so
  students see and hear the same moment (needs the server's LiveKit `room.sync_streams: true`).
- Slide snapshots: while sharing, students in **Audio** data-saver mode get a still picture of the
  shared screen when it changes.
- Whiteboard: the website's board (long page, no zoom, clearer cursors, menus that stay on screen,
  picture and PDF import). Its meeting bar is mic, camera, chat, roster, student videos and Stop;
  Leave / End, Mute all and annotate permissions are on the class window and in the roster.

## Toolbars

- Share toolbar: Live · mic · camera · microphone/camera settings · student videos · Video · Eco ·
  computer sound | chat · roster (raised-hand count, fullscreen alerts) · Annotate | Stop. No separate
  raised-hands or Admit button.
- Annotation tools: drawing only (pen, highlighter, shapes, text, laser, eraser, undo / redo, clear,
  colour and size, Drawing / click-through, dock direction). Nothing here repeats the share toolbar;
  annotating starts and stops from the share toolbar's pen.
- Students draw only on the whiteboard (server rule), so the share's student-drawing controls are gone.

## New on the desktop

- Second monitor: sharing one monitor keeps the class window (roster, chat) open on the other
  instead of minimising it; it goes back where it was when the share stops.
- The PC and screen stay awake while a class is open.
- Taskbar alerts: the taskbar button flashes and shows a red dot for raised hands, messages and
  fullscreen alerts while the class window is in the background.
- **Start with Windows** (dashboard): opens minimised at sign-in, and a notification pops up 5 minutes
  before each of your timetabled classes.

## How it was built and checked

- 186 unit tests and the typecheck pass on Linux; the web-sync check matches classroom `main` eaec11d.
- Built on Linux: the helper with zig (mingw-w64 target), the installers with electron-builder and a
  portable WoW64 Wine 10.0. Checked in the package: version 1.3.0, icon, `affinity-helper.exe`,
  the new bundle and the pdf.js worker.
- **Not included:** `share-sidecar.exe` (the native screen-share publisher). Its build needs the
  Microsoft C++ SDK, which this build machine could not download. The app publishes the share from
  Electron instead (the existing fallback; capture still uses Windows.Graphics.Capture with the
  classroom windows excluded).
- **Not checked here (Windows only):** capture exclusion, computer sound, the annotation overlay,
  the second-monitor move, taskbar badge, keep-awake and Start with Windows. Use `TESTING.md` on a
  Windows 10 or 11 PC.
