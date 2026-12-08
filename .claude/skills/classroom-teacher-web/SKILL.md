---
name: classroom-teacher-web
description: Operate the classroom web app as a teacher by driving a browser (Playwright, Chrome automation or computer use) - sign in, start or re-enter a class, manage mic/camera/noise removal, roster and raised hands, chat, share screen, run the whiteboard, end the class. Use when asked to teach, demo, test or rehearse a class in the web app UI, or to automate a teacher flow there. For teaching through tools without a browser, use the classroom-ai-teacher skill.
---

# Teaching in the classroom web app (browser)

Labels below are the app's own `aria-label`s, button texts and `data-testid`s
(`apps/web/src/components/classroom/`, `apps/web/src/lib/whiteboard/`).
Prefer role + name selectors (`getByRole('button', { name: 'End class' })`)
and the test ids; the layout changes between phone, tablet and desktop.

## Rules that save a class

- Current behaviour of every area: `docs/CURRENT_STATE.md` (updated 2026-12-08). If a label below is not found, trust the code and that page over this skill.
- A pop-up asks **Full screen** / **Not now** each time a class opens (`[data-testid=fullscreen-ask]`, `fullscreen-ask-yes` / `fullscreen-ask-no`); automation clicks **Not now**.

- **One teacher connection per class.** Opening the same class in a second
  tab, or the Windows/Android app, with the same account disconnects the
  first (on the work branch, sign-in on a second device warns first: `in-class-warning`, `in-class-takeover`, `in-class-cancel`). Never do it while an AI teacher runs the class on that account.
- Camera, microphone and screen sharing need permission prompts and a real
  click (user gesture). With automation, launch Chromium with
  `--use-fake-ui-for-media-stream` (tests) or click through the prompts.
- Students cannot hear the class until the teacher is connected; they see
  "Waiting for teacher…" until then and "Teacher is in the room" after.

## Sign in and start

1. `/login`: fill `input[name=email]`, `input[name=password]`, click the
   submit button. First sign-in of a new account lands on
   `/account/password` (fields `current`, `new`, `confirm`).
2. `/teacher/dashboard`: the "Now / Next class" card has **Start class** (or
   **Re-enter class** / **Re-enter** when it is running). Timetable rows have
   the same buttons. Ad-hoc: the form with **Campus**, grade, **Divisions**,
   **Subject / title** and **Start extra class**.
3. The class opens at `/classroom/<CODE>`. The teacher dock is
   `[data-testid=teacher-dock]`.

## In class (teacher dock)

| Want | Control |
| --- | --- |
| Microphone | **Unmute microphone** / **Mute microphone** |
| Noise removal | the caret on the mic, **Microphone options** (`[data-testid=mic-options]`): radio **Standard / Enhanced / Strong**, checkbox **Voice focus**; status line `[data-testid=mic-options-status]` |
| Camera | **Turn camera on** / **Turn camera off** (starts off); with two or more cameras a picker (`[data-testid=camera-picker]`) asks which one each time |
| Share screen | Chrome/Edge only. **Share screen** / **Stop sharing screen**; an always-on-top share toolbar window opens (mic, camera, Videos, Chat, Roster with the hand count `hud-hands-count`, **Smooth** for playing video, Stop). Videos, Chat and Roster open as panels inside that window. The class-home toolbar is locked while sharing |
| Whiteboard | **Share a whiteboard (students see it live)**; on the board the red button offers **Pause** (button then reads **Resume board**, `wb-paused-badge`) or **Stop** |
| People | **Open roster** (shows "(n raised hands)"); search **Search students**; long lists show **Show N more** (`[data-testid=roster-more]`) |
| Entry | No waiting room: students enter on their own. **Remove** (roster) takes one out; they may join again |
| Student annotation | roster pen button per student (`roster-annotate`): **Let <name> annotate the whiteboard** / **Stop <name> annotating**; only while the whiteboard is open; students cannot ask |
| Raised hands | toast `[data-testid=raised-hands-toast]` with **Let <name> speak** (lifts the teacher mute and lowers the hand; the student switches the mic on themselves) |
| A student's mic | roster mic or the mic badge on their video tile: one click on a locked mic unlocks it and asks the student (Unmute / Stay muted); never switched on remotely. **Mic settings** beside **Mute all** sets who may unmute |
| Spotlight | roster star, up to 4 students |
| YouTube | **YouTube** in the dock, paste a link; students play it in step |
| Chat | **Open chat**; **To:** (Everyone, or search a student for a private reply); **Chat message**, **Send message**; paperclip sends a file (≤20 MB) |
| Everyone quiet | **Mute all** (top of the roster; there is no unmute-all) |
| Videos | class home: the video grid fills the stage (`[data-testid=video-panel]`), pages with **‹ / ›** in its header; share / whiteboard: a Videos panel with a 2 → 4 → 6 button. Nothing rotates on its own |
| Leave / End | one **Leave** button (`[data-testid=leave-end]`) opens a menu: **Leave class** (`leave-end-leave`, only you) or **End class for everyone** (`leave-end-end`), then the dialog `[data-testid=end-class-confirm]` -> **End class**; the summary is `[data-testid=class-summary]` |

## Whiteboard

The board fills the screen (`[data-testid=wb-host]`); the meeting bar on the
right (`[data-testid=meeting-bar]`) keeps mic, camera, chat, roster
(`wbm-people`), student videos (`wbm-videos`) and **Stop whiteboard** (`wbm-stop`).
Annotation (roster pen button), **Mute all** (top of the roster) and
Leave / End (class home, after **Stop whiteboard**) are not on this bar.

Left tool column (groups open a flyout):

| Group | Tools |
| --- | --- |
| **Select** (V) | tap/drag to select; move, resize handle; selection bar `[data-testid=wb-selection-bar]` with **Duplicate selection**, **Delete selection** |
| **Draw: pen, highlighter, text** (P / H / T) | text tool places a box (`[data-testid=wb-text]`); hold still at the end of a stroke to snap it to a clean shape |
| Laser (L) | fading pointer, not saved |
| **Shapes: line, arrow, rectangle, ellipse, triangle** | **Fill shapes** toggle |
| **Erase** (E) | eraser, area eraser, **Clear page** |
| **Colour and size** | palette, **Thickness** |
| **Undo (Ctrl+Z)**, **Redo (Ctrl+Y)** | |
| **Pages and background** | **Previous page**, **Next page**, **New page**, **Background**: white, grid, lined, dots, graph, black |
| **Image and export** | (no Pan tool and no teacher zoom: the board only scrolls) **Insert image or PDF** (also Word, PowerPoint, Excel) (`wb-insert`; file input `wb-file`, PDF pages stack down the board), **Export PNG** (what is on screen), **Export PDF** (all, screen-high sheets) |

One long page: 1920 wide, fixed top edge, runs far down. Scroll with the
wheel, two fingers, PgUp / PgDn, the rail `[data-testid=wb-scroll]` or
**Back to the top of the board** (`wb-scroll-top`, Home). Students see the
band the teacher is on, scaled to their width. Raised hands and notices
float at the bottom right and never move the board.

## Checking what students see

Open a student with a signed school-app link (`apps/web/scripts/make-join-link.mjs`)
in a second browser context. "Teacher is in the room" confirms presence; the
board and shared screen fill the student stage; "Your teacher has ended this
class" and the star rating follow **End class**.
