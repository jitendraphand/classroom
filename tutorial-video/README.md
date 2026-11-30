# Teacher tutorial video (web)

A 4-minute narrated YouTube tutorial for teachers using the web app.

- `youtube.txt`: title, description, chapters, tags
- `subtitles.srt`: English captions to upload to YouTube
- `thumbnail.png`: 1280×720 YouTube thumbnail
- `tutorial.mp4` / `tutorial-720p.mp4`: the rendered video. Not in git (too large); see the session that made them.

## Rebuilding after UI changes

All against a LOCAL test stack (never production), like `apps/web/scripts/e2e/full-class.mjs`:

1. `V=<work dir>`, with `cams/`, `shots/`, `audio/`, `assets/` (slide.html, worksheet.pdf), `tts/` (Kokoro `kokoro-v1.0.onnx` + `voices-v1.0.bin`)
2. `python3 scripts/avatars.py $V/cams`: cartoon webcam loops for the demo people
3. Fresh database, then `V=$V PWFILE=<admin initial password file> node scripts/record.mjs`: screenshots and highlight boxes
4. `python3 scripts/tts.py $V`: narration from `scenes.json` (Kokoro voice `am_michael`, speed 0.9)
5. `python3 scripts/compose.py $V $V/tutorial.mp4`: video, `chapters.txt` and `subtitles.srt`

Edit `scenes.json` to change the narration, captions, highlight boxes or zoom.
