# MCSQuiz

A personal study app: six subjects, question banks written from the lecture notes, an
offline-first PWA, a weekly league, and a content portal so a new bank reaches every
device without a redeploy.

```
vault (01_Semester_1/*/07_Quizzes_&_Anki/Quiz_*.json)   <- the master copy
        |  portal_content.py sync        (validate -> merge -> publish)
        v
Supabase: content_banks + content_meta                   <- the content portal
        |  content_manifest() / content_bank()
        v
the PWA: service worker + cached manifest + cached banks  <- offline first
```

> Working on this repo with an agent? Read [AGENTS.md](AGENTS.md) first — the gate,
> the release flow, the RTL/copy rules and the data-safety rules live there.

For the engineering map, operational runbook, security boundaries, and testing
notes, start at [docs/engineering/README.md](docs/engineering/README.md).

## Product stage

This is currently a free MVP for hands-on study and feedback, not an academy
management platform. The future ideas are recorded as unscheduled
[GitHub issues](https://github.com/AboALhasanx/mcsquiz/issues?q=label%3Afuture)
and summarized in [ROADMAP.md](ROADMAP.md). Current near-term themes are the
owner's admin dashboard, question quality, and safe internal AI foundations.

## Run it locally

```bash
cd mcq-portal
python -m http.server 8081        # the app is a static site
PORTAL_BASE_URL=http://127.0.0.1:8081 python tests/run_all.py
```

The suite needs Playwright with Chromium (or set `PORTAL_CHROMIUM` to a local browser).

## Startup and bank loading

The boot path reads the manifest and renders the catalog without waiting for all quiz
banks. Opening a quiz loads that bank on demand; other banks warm in the background with
at most four concurrent workers, starting after the first screen. A valid local bank
cache can satisfy the request immediately. Search, review and VS render before full
hydration and refresh when banks become available. This improves time to first useful
screen; it does not eliminate later background downloads.

For release 1.13.5, the first quiz needed one bank request before it was ready, versus
303 bank RPCs observed before the change. This is a request-count observation, not a
claim that total eventual downloads or bytes fell by the same percentage. See
[testing evidence](docs/engineering/testing-and-risks.md#startup-performance-evidence)
for the timing caveats.

## The gates

```bash
python tools/ci.py            # static audit + the behaviour suite (one command)
python tools/ci.py --fast     # the audit only
python tools/audit.py         # silent failures, dead code, orphan ids, unclosed timers
python tools/audit.py --json  # machine readable
python tools/clean_qa_users.py --dry-run   # throwaway accounts the specs left behind
```

`tools/ci.py` runs the sweep after the suite (a missing management token never fails the gate):
the browser specs create real accounts, and their own cleanup is best-effort.

`tools/audit.py` compares against `.audit-baseline.json`: only **new** findings fail.
Mark a deliberate exception inline with `// audit-ignore: reason`.

## The runtime audit (a real device)

```bash
adb forward tcp:9222 localabstract:chrome_devtools_remote
node tools/audit_runtime.js
```

It instruments `setInterval` / `setTimeout`, drives every screen, and reports what is
still alive (zombie timers with their source line), unhandled rejections, storage keys
left behind, and a session that survived leaving a quiz.

## Release

The version lives in `VERSION` and follows [SemVer](https://semver.org/); the manifest,
the service worker cache name (`mcq-portal-<version>`) and the app's `SHELL_VERSION`
follow it.

```bash
python tools/release.py patch --note "fix: the quiz clock stops on leave"
python tools/ci.py
npx -y vercel@latest deploy --prod --yes --project mcq-portal --verify
```

`CHANGELOG.md` is kept in the Keep a Changelog format. Deploys are explicit; the
committed GitHub Actions workflow runs the static audit on pushes and PRs; the
browser behavior suite requires manual dispatch.

## Content

The vault is the master. A bank is one JSON file per chapter model:

```
01_Semester_1/<Subject>/07_Quizzes_&_Anki/Quiz_Ch<NN>_Model<A|B>_<Slug>.json
```

Two models per chapter (النموذج أ / النموذج ب). A separate `bank_kind: "source"`
track keeps original exam MCQs in their source order; it is filtered apart from
conceptual practice, and a disputed source key stays ungraded. The authoring rules,
the schema and the publishing steps live in the vault:
`00_STUDIO_HUB/guides/QUIZ_BANK_PROTOCOL.md`, `SOURCE_QUIZ_PROTOCOL.md` and
`00_STUDIO_HUB/guides/PORTAL_PUBLISH.md`.

```bash
python 90_Shared_Toolbox/tools/portal_content.py sync     # publish what changed
python 90_Shared_Toolbox/tools/portal_content.py status   # what is live
python 90_Shared_Toolbox/tools/portal_content.py pull     # refresh the bundled fallback
```

## The app in one file

| file | what it owns |
|---|---|
| `js/app.js` | the shell: catalogue, quiz, results, stats, league view, account, tour |
| `js/cloud.js` | identity (handle + PIN), the personal-data store, the merge, the encryption |
| `js/league.js` | the weekly board and the share card |
| `js/content.js` | the content-portal client (manifest + banks) |
| `js/pwa.js` | the service-worker registration and the install prompt |
| `js/debug.js` | the local log and the crash reports |
| `js/vendor/npm/` | the Supabase client, vendored (no CDN at runtime) |

## Endpoints

| path | what |
|---|---|
| `/api/avatar.js` | proxies `t.me` avatars so the share-card canvas stays clean |
| `/api/health.js` | liveness + the running version |
| `/api/log.js` | where the app reports a crash (function log; no personal data) |

## Security

Read [SECURITY.md](SECURITY.md). Local study data is not encrypted at rest in browser
storage. Supabase sync encrypts its bundle client-side when supported; Telegram
CloudStorage does not use that encryption path. The PIN is stored in browser
`localStorage` while signed in and sent over HTTPS to account RPCs. Row scoping uses a
client-asserted identity, not proof of identity. Runtime dependencies are self-hosted,
but the app still uses Supabase, Telegram services, and the avatar proxy.

## License

MIT — see [LICENSE](LICENSE).

## Roadmap

Ideas recorded for later — see [ROADMAP.md](ROADMAP.md) and the linked
[`future` issues](https://github.com/AboALhasanx/mcsquiz/issues?q=label%3Afuture).
