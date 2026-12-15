# AGENTS.md — MCSQuiz (mcq-portal)

Rules for any agent working in this repository. Short on purpose: the long form is in
`README.md` (how it runs), `SECURITY.md` (threat model), `QUALITY.md` (the gates),
`ROADMAP.md` (what is next) and `CHANGELOG.md` (what shipped).

## 1. What this repo is

The PWA that students actually open. **It is not the master of the content**: the
question banks live in the vault (`01_Semester_1/<Subject>/07_Quizzes_&_Anki/`), are
published to Supabase by `portal_content.py`, and only the pulled bundle
(`data/index.json` + `data/banks/*`) lands here. Editing a bank in `data/` is always
wrong — fix it in the vault and re-pull.

## 2. Before touching anything

```bash
git status                     # expect clean; this repo is public
python tools/ci.py --fast      # audit, ~2 s
```

Read the files you are about to change. This is a small vanilla-JS app with no build
step: `index.html` + `js/*.js` + `css/*.css` are shipped as-is.

- **Approval gate for product changes:** inspection, testing, review, and proposal
  requests are read-only. Do not change app logic, student-facing UI/presentation, or
  question content until the user clearly authorizes implementation of a defined
  change. An acknowledgement such as “okay” or “continue” after findings or a proposal
  is not, by itself, approval. Content publishing and release/deploy remain separately
  gated by the existing rules.

## 3. The gate (no exceptions)

```bash
python -m http.server 8081 &                     # the suite drives a real browser
PORTAL_BASE_URL=http://127.0.0.1:8081 python tools/ci.py
```

- Green means **audit + the whole behaviour suite** (504 checks at release 1.13.5;
  use the run's summary as the authority when the suite changes).
- Never report "done" on a red or unrun gate. If a spec fails for an environmental
  reason (rate limit, flaky device), say so explicitly instead of calling it a flake.
- The specs create real accounts on the live Supabase project; `tools/ci.py` sweeps
  them afterwards. Do not point the suite at production and leave rows behind.
- `tools/audit.py` fails only on **new** findings against `.audit-baseline.json`;
  a deliberate exception is marked inline `// audit-ignore: reason`.

## 4. Release and deploy

```bash
python tools/release.py patch|minor|major --note "one line for the changelog"
PORTAL_BASE_URL=http://127.0.0.1:8081 python tools/ci.py
git add <reviewed-release-files> && git commit && git push origin master
npx -y vercel@latest deploy --prod --yes --project mcq-portal --verify
```

- `VERSION` is SemVer and drives the manifest, `SHELL_VERSION` and the SW cache name
  (`mcq-portal-<version>`). A new shell only reaches a device after a reload — verify
  on the device **after** reloading, never on the already-open page.
- Startup paints the catalog from the manifest and loads the chosen bank on demand;
  remaining banks warm in the background with at most four workers. Search, review and
  VS may render before hydration and refresh when banks arrive. Test first-screen and
  background behavior separately.
- Pass `--project mcq-portal` when deploying from a fresh/unlinked worktree. Without an
  explicit project, Vercel may create a new project instead of updating production.
- If the checkout is dirty, preserve its changes and stage only reviewed release files;
  do not use `git add -A` or pull over unreviewed bank/source changes.
- Content needs no deploy: `portal_content.py sync` + `pull` is enough. Deploy the
  shell only when the bundle/precache changed.
- Deploys are explicit: ask before shipping a release the student did not ask for.

## 5. Non-negotiables for the UI

- **Arabic first, RTL.** Every new string is Arabic (MSA, no dialect); technical terms
  stay in clean English with no parenthetical echo. `←` inside Arabic lines, `→` in
  English ones.
- **No AI-slop copy.** No filler, no "مرحباً بك في تجربتك التعليمية", no emoji in UI
  text. Short, literal, useful.
- **Mobile first.** Tap targets ≥ 40 px, one hand, dark theme by default, light theme
  must not break. Test at 402–533 px wide.
- **Accessibility is part of the gate**: every icon-only control has `aria-label`,
  focus is visible, sheets close with ✕ / Esc / swipe-down.
- The logo is never redrawn — the favicon points at `assets/brand-image-light.png`.

## 6. Data and accounts — handle with care

- Accounts are **username + 4-digit PIN**. The PIN is the only credential: never log
  it, never send it anywhere but the RPC, never leave it in storage after sign-out.
- Personal study data in browser storage is **not encrypted at rest**. Supabase sync
  encrypts its bundle client-side when Web Crypto and the PIN are available; Telegram
  CloudStorage does not use that encryption path. A device without a usable PIN must
  never overwrite the Supabase copy (`needs-pin`, not "push empty"). See `SECURITY.md`.
- The **service_role key never enters this repo** (or any file under it). Writes go
  through the RPCs in `db/*.sql`, applied with `tools/db_apply.py`.
- Any destructive database action (delete rows, reset a table, re-publish content)
  needs the student's explicit approval first.

## 7. Devices

- Local suite: `python -m http.server 8081` + `PORTAL_BASE_URL`.
- Tablet/phone: `adb forward tcp:9333 localabstract:chrome_devtools_remote`, then
  Playwright `connectOverCDP('http://127.0.0.1:9333')`. Re-add the forward after every
  device reconnect; a stale port refuses the websocket.
- Cache busting in a browser: `?t=<timestamp>` (bypasses the worker). `?debug=1` exposes
  `window.__portal` — never leave the debug panel visible on the student's device.

## 8. Definition of done

1. The gate is green (paste the summary line).
2. The behaviour is verified on the deployed build at phone/tablet width, not just
   locally — and on the device itself when the change is device-specific.
3. `CHANGELOG.md` has the entry (via `release.py`), `ROADMAP.md` moves the item if it
   was listed there, and the version was bumped when the shell changed.
4. Committed and pushed. No secrets, no `node_modules`, no local artefacts.
