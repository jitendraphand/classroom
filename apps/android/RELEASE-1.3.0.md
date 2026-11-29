# Classroom Teacher 1.3.0 (Android)

Version 1.3.0-20261129, version code 341. Built 2026-11-29 from the `android` branch with classroom
`main` (eaec11d) merged in. Android 8.0 to 15. Teachers only.

| File | Size | SHA-256 | Use |
| --- | --- | --- | --- |
| `classroom-teacher-release.apk` | 25,343,035 bytes | `5aecc60b0a0be3a3ecd9c2a13e9136079880fc41e0a3566bd78294e9b2dc4cdf` | For teachers: ARM phones and tablets, signed with the new release key |
| `classroom-teacher-debug.apk` | 63,153,212 bytes | `6f21499ad43dc9950379bca80f9da1c611fdee35d39982aede7b93441fa1ffe0` | Testing only (every ABI, debug key) |

New release key (1.1.0 / 1.2.0 were never given to teachers, so nothing has to install over them):
certificate SHA-256 `57:3F:0A:15:1C:4F:A3:9A:51:8A:3D:F4:AD:C8:94:20:A5:07:DA:9F:07:36:E2:A4:4E:F9:FB:E9:B0:49:40:ED`.
Keep the keystore safe: every later update must be signed with it. For CI builds, store it as the
`ANDROID_KEYSTORE_*` repository secrets (see `COMPATIBILITY.md`, "Building and releasing").

## Same as the website (server changes since Nov 21)

- No waiting room: students enter on their own. No Admit, no Waiting room switch.
- Roster rows as on the website: numbered raised-hand badge, name with its status underneath,
  three-state mic (locked / allowed / live; a student may only be allowed to unmute with the camera
  on), pin, lower hand, annotate pen (whiteboard only, the teacher's choice: students cannot ask),
  spotlight star, and **Remove** last (two taps). Mute all at the top.
- Student videos page instead of rotating every 8 s: up to 6 tiles (you + 5) with ‹ n/m › arrows and
  the camera count; the server samples only the cameras on screen.
- One **Leave** button: Leave class / End class for everyone. "Students" is now "Roster".
- Raised-hands strip: "Let … speak" (unmute + lower the hand).
- Ad-hoc class: grade, then any mix of the campuses assigned for it, then divisions. No camera-count choice.
- Lip sync: camera and microphone publish as one stream (server LiveKit `room.sync_streams: true`).
- Slide snapshots: while sharing, students in **Audio** data-saver mode get a still picture when the
  screen changes.
- Students draw only on the whiteboard (server rule): their ink on a shared screen is gone.
- Whiteboard: the web's long page (fixed width and top, scrolls down; no zoom), pictures and PDF pages
  uploaded once for the class (`asset:` items), uniform-width strokes. Its bar: mic, chat, roster, Stop.
- Class icons are the website's (generated from `Icons.tsx` by `scripts/ui-icons-android.mjs`).

## New on Android

- **Annotate over any app while sharing.** The marks are part of the share; the tools are a separate
  row under the bubble (pen, highlighter, colour, undo, clear, draw / click-through). The bubble's
  long-press menu holds the share controls (mic, Annotate on/off, phone sound, open the app, stop):
  no button is in both. Both are hidden from students by Android.
- **Share one app only** (Android 14+): the system picker offers a single app or the whole screen.
- **Phone sound** with the share (Android 10+): sound from apps (a video) mixed into your microphone
  stream. Apps that forbid capture stay silent.
- **Do Not Disturb while sharing**: asked once; the app turns it on for the share and back off after.
- **Screen stays awake** in class, also while sharing another app.
- **Alerts in the background**: raised hands and student messages as notifications (vibrate), and a
  picture-in-picture window with the class videos when you leave the app (never while sharing).
- **Class reminders**: a notification 5 minutes before each of your timetabled classes, even with the
  app closed (set again whenever the home screen loads; cleared by a phone restart until then).
- **Document camera**: long-press the camera button for the back camera at 720p, sharper for pages.
- **Whiteboard**: take a photo straight onto the board; import PDFs (up to 40 pages).

## How it was checked

- Unit tests (JVM): all pass, including new ones for the mic states, video pages, ad-hoc campuses,
  snapshot rules, reminders, the web icons and the removed waiting room.
- Built here with the Android SDK 35 and Gradle: debug and release (R8 shrinking), release signature
  verified with apksigner.
- **Not checked: the app on a phone.** This environment cannot run Android. Before giving it to
  teachers, try one phone: sign in, ad-hoc class with two campuses, camera and document camera, share
  one app and the whole screen, annotate (draw, click-through, undo, clear), phone sound, Do Not
  Disturb, whiteboard with a PDF and a photo, roster (allow mic, annotate pen, Remove), page arrows,
  leave and end, picture-in-picture, a reminder. If the release build misbehaves where the debug build
  does not, report it (code shrinking removed something) and use the debug build meanwhile.
