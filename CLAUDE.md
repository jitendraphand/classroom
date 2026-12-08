# e-Gurukul classroom — read this first

Live online classes for Gurukul Olympiad School: teachers teach from a browser, students join from the school app (or the temporary join form), admins watch and run the school timetable.

- **Web app:** Next.js 15 in `apps/web`.
- **Services:** LiveKit 1.13.9, Postgres 16, Redis. Caddy for TLS.
- **Other code:** the AI teacher is in `apps/ai-teacher`. Deploy scripts are in `scripts/`, and the infra templates are in `infra/`.

## Which documents are true today

| Read | For |
|---|---|
| [docs/CURRENT_STATE.md](docs/CURRENT_STATE.md) | How every area works **now** (start here) |
| [docs/DECISIONS.md](docs/DECISIONS.md) | What was tried and reversed, and why. **Do not bring a reversed feature back** without the user asking. |
| [docs/REGRESSION_GUARDS.md](docs/REGRESSION_GUARDS.md) | What must keep working on each device, and the checks to run before a merge |
| [docs/PROTOCOL.md](docs/PROTOCOL.md) | The contract between the server and every client (identities, data topics, endpoints) |
| [docs/DEPLOY-VPS.md](docs/DEPLOY-VPS.md), [docs/DEPLOY-CADDY.md](docs/DEPLOY-CADDY.md), [docs/TURN-443.md](docs/TURN-443.md) | Servers and upgrades |
| Other `docs/*.md` | Topic deep dives. Each one is dated, and where it disagrees with CURRENT_STATE, CURRENT_STATE wins. |

**`docs/archive/` is history, not status.** It holds:
- the 2026-11-26 audit reports (`docs/archive/audit-2026-11-26/`);
- the October code review and fix notes;
- old measurements and progress notes.

Many of their findings were fixed, reversed or removed later. Never quote them as open issues or as current behaviour; check the code instead. Git history before 2026-10-28 is not on `main`.

## Standing rules from the owner

- **Ask first.** Before starting any rebuild or new piece of work, ask the owner and get their answers.
  - Build in parts, and report after each part.
- **Pushing:**
  - Never push to `main` without the owner's explicit OK for that push. One OK covers one push.
  - Work on the session's `claude/...` branch.
  - **Android and Windows apps are on hold.** Never push to the `android` or `windows` branches. Web changes may break them; note it in the commit and in PROTOCOL.md.
- **Deploying and servers:**
  - Do not deploy. The only exception is a test server, when the owner says so for that task.
  - Do not touch production systems without explicit authorization.
  - No destructive tests.
- **Secrets:**
  - Never commit, print or quote secrets, credentials or tokens, in code, docs or reports.
  - API keys come only through the secure credential form.
- **Commits:** one commit per part, with a message that says *why*, not only *what*. The history is how later sessions learn the reasons.

## Before you change anything

1. Read the area in `docs/CURRENT_STATE.md`, and that area's row in `docs/DECISIONS.md`.
2. Look for a `data-testid` or a source-shape test that pins the behaviour:
   - search `apps/web/tests/`;
   - the tests are named after their round (e.g. `dec4.test.ts`, `dec8drops.test.ts`).
3. After the change, run:
   - `cd apps/web && npm test && npm run typecheck && npm run lint`;
   - `npm run build` when the change touches imports (client bundles must not pull Node modules).
   - Then run the device checks in `docs/REGRESSION_GUARDS.md` that apply.
4. Update `docs/CURRENT_STATE.md` (and `DECISIONS.md` if something was reversed) in the same commit.

## Local test stack (cloud sessions)

The sessions use a local Postgres, Redis, LiveKit and `next dev` (or a production build). The env file is `apps/web/.env.local`.
- The full-class browser run is `apps/web/scripts/e2e/full-class.mjs`.
- Playwright and Chromium are pre-installed.
- Local LiveKit tests need the sandbox HTTPS proxy variables unset.
