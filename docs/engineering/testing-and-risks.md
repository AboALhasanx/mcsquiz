# Testing and known risks

This page is an evidence guide, not a second scorecard. The canonical gate commands and the current suite size belong in [QUALITY.md](../../QUALITY.md); retrieve counts from the run output rather than copying a number here. The code-inspection notes began on 2026-11-13; the dated release evidence below is not a comprehensive visual, device, or security review.

## Gates and test layers

| Layer | What it exercises | How to run / evidence |
|---|---|---|
| Static audit | `tools/audit.py` checks shipped JS/CSS/HTML and Python tools; only new findings versus `.audit-baseline.json` fail. Informational findings may remain. | `python tools/ci.py --fast` or `python tools/audit.py`; [QUALITY.md](../../QUALITY.md), [tools/ci.py](../../tools/ci.py), [tools/audit.py](../../tools/audit.py) |
| Browser behavior gate | `tools/ci.py` audits, serves the checkout locally, then invokes the explicit `SPECS` list in `tests/run_all.py`. Each spec uses Playwright and reports named checks. The runner prints the aggregate and reads `tests/report.txt`. | `python tools/ci.py`; [tests/run_all.py](../../tests/run_all.py), [tests/common.py](../../tests/common.py) |
| Runtime/device audit | `tools/audit_runtime.js` drives a real device over CDP and observes timers, rejections, storage, and quiz-session cleanup. This is separate from the local browser gate and requires a connected device. | `node tools/audit_runtime.js`; [tools/audit_runtime.js](../../tools/audit_runtime.js), [README.md](../../README.md) |
| Vault device sweeps | Cross-device sync and tablet online/offline sweeps are maintained outside this checkout and require the device/tooling described by the vault QA scripts. | References in [QUALITY.md](../../QUALITY.md); not run as part of `tools/ci.py`. |
| Standalone scenario/probe scripts | Files such as `tests/test_network_data_consumption.py` and `tests/test_adversarial_continuity.py` contain additional browser scenarios, but are not in `tests/run_all.py`'s `SPECS` list. Do not assume the main gate runs them. | [tests/run_all.py](../../tests/run_all.py), [tests/test_network_data_consumption.py](../../tests/test_network_data_consumption.py), [tests/test_adversarial_continuity.py](../../tests/test_adversarial_continuity.py) |
| VS local PostgreSQL regression | `tests/vs_room_postgres.cjs` runs migrations 006/011/012 in in-memory PGlite and checks room permissions and state transitions as an anonymous client. | Install PGlite and run instructions in [QUALITY.md](../../QUALITY.md). Does not validate the hosted project, PostgREST, Realtime, or production migration ordering. |

The account and security specs are not pure mocks: account flows call the configured Supabase RPCs. `tools/ci.py` attempts a best-effort cleanup after the suite, and the account spec also attempts to delete its generated account. Run the full gate only in its intended test setup and inspect cleanup results; do not point it at production casually. In addition, `tests/run_all.py` removes `tests/report.txt` at startup. Preserve existing report changes before running it.

## Offline and content behavior: limits visible in code

- **Offline readiness is conditional, not a cold-offline guarantee.** `loadData()` first requests the live content manifest, then reuses `portal_manifest_v1`, then fetches the bundled `data/index.json` if neither is available. Banks are loaded on demand and warmed in the background; a first-ever offline quiz still needs its bank in local storage or the service-worker precache. The dedicated offline specs first seed online and then test offline. See [`js/app.js`](../../js/app.js) (`loadData`, `ensureBank`, `ensureAllBanks`), [`sw.js`](../../sw.js) (`CORE`, install/fetch), and [`tests/test_offline.py`](../../tests/test_offline.py).
- **Partial precache is possible by design.** The service worker installs with `Promise.allSettled` for its `CORE` requests, so a failed asset request does not fail the whole installation. The offline spec checks that the worker takes control and that a quiz flow works after an online seed; it does not prove every precache item succeeded on every browser/device. See [`sw.js`](../../sw.js) and [`tests/test_offline.py`](../../tests/test_offline.py).
- **A live bank failure does not automatically switch that bank to the bundled file.** If the manifest came from the portal, `ensureBank()` calls `PortalContent.bank()`. It can use an existing cached bank if present, but otherwise reports a per-bank failure; it does not retry that bank from `data/banks/`. Static-manifest loading does retry versioned then unversioned URLs for service-worker compatibility. This is a code-inspection limitation, not a reproduced release failure. See [`js/app.js`](../../js/app.js) (`ensureBank`) and [`js/content.js`](../../js/content.js).
- **Local browser coverage deliberately does not cover the live content RPC path.** For localhost, `tests/common.py` aborts requests to `content_manifest` so the specs use bundled content rather than fan out across remote bank RPCs. That makes the local behavior tests deterministic, but they do not establish live-portal availability or live-bank fallback behavior. See [`tests/common.py`](../../tests/common.py) and [`tests/test_catalog.py`](../../tests/test_catalog.py).
- **VS 2.0 1.16.1 is deployed, with live-match verification still limited.** The final sequential CI run passed 658 checks; its 71-check VS 2.0 browser spec passed alongside the standalone in-memory PostgreSQL check. Migration 012 was applied after confirming there were no existing rooms; a live catalog check confirmed anon/authenticated cannot directly select `vs_rooms`, while the protected RPC remains executable. The Vercel deployment reached `READY`; the production alias serves `sw.js`, `manifest.json`, and `js/app.js` at version 1.16.1 (HTTP 200). Supabase's security advisor still reports generic anon/authenticated `SECURITY DEFINER` warnings for token-protected room wrappers; review detailed findings alongside their capability checks. A real two-player Realtime match, legacy-client compatibility, and a physical device were not tested. A physical-device check was waived at the user's direction.

## Timing cases: test evidence vs. defect claims

- **Sign-out waits for in-flight sync before local clearing.** In [`js/app.js`](../../js/app.js) the logout handler awaits `pullOrPush()` when online and then calls `signOut()` and `clearPersonal()`. [`tests/test_accounts.py`](../../tests/test_accounts.py) replaces sync with a 1.5-second promise, inspects local history/bookmarks/bests/PIN/account at 800 ms, and then asserts those local values are cleared after sync completes. This confirms the intended ordering and the intermediate state while sync is pending. The test does **not** show that data remains after logout completes, and this inspection did not reproduce a sign-out defect. It is a timing-sensitive scenario; rerun the account spec in the approved test setup if changing this flow.
- **Catalog timing assertions are condition-based for quiz opening.** [`tests/test_catalog.py`](../../tests/test_catalog.py) waits for the start button instead of assuming the bank is ready after a fixed 800 ms. Subject switching still uses a short UI settle wait; the test also checks that it emits no Supabase API requests.

## Startup performance evidence

Release 1.13.5 changes the startup shape: the manifest renders the catalog, the chosen
bank loads on demand, and background hydration is capped at four workers. The full gate
passed 504 checks; the release was deployed and reloaded on an Infinix X6878 phone. The
installed PWA reported shell `1.13.5`, had an active service-worker controller, opened a
12-question quiz start card, and returned to a nine-row catalog after reload. An
offline-mode emulation inside Chrome also reloaded the cached catalog with no page
errors; this was DevTools emulation, not airplane mode.

In one pre-release network-profile run, local-new versus production-old results were:

| Profile (download / latency) | Catalog | First quiz |
|---|---:|---:|
| Fast (10 Mbps / 40 ms) | 2.86 s vs 49.39 s | 3.87 s vs 49.79 s |
| Typical (1.5 Mbps / 150 ms) | 6.96 s vs 51.03 s | 7.59 s vs 51.19 s |
| Slow (0.4 Mbps / 400 ms) | 20.97 s vs 62.02 s | 22.76 s vs 62.18 s |

These are single-run local-versus-production comparisons, not a controlled before/after
benchmark on the same deployment. A separate post-release phone reload was 8.06 s, also
one observation. Use them as directional evidence only; do not publish an SLO or claim a
precise phone latency improvement. The strongest direct startup metric is one bank RPC
before first-quiz readiness instead of 303 observed before the change. Remaining banks
still download in the background, so this does not prove lower eventual bytes.

## Verification record for the 1.13.5 documentation update

- **Previously run for release:** `python tools/ci.py` — 504 checks, zero failures; live QA account cleanup reported two synthetic accounts removed.
- **Device evidence:** production phone PWA reloaded at 402px-class phone scale, shell `1.13.5`, service worker controlled, first quiz card opened without answering, and Chrome offline emulation returned to a nine-row catalog without page errors.
- **Not run for this documentation-only update:** the full suite or runtime audit. The main checkout contains unrelated local bank/source changes and a generated `tests/report.txt`; preserve them. Run `python tools/ci.py --fast` and link checks after editing docs.
- This record describes only the commands run for this change. For any later code change, use the full repository gate and device checks required by [AGENTS.md](../../AGENTS.md) and [QUALITY.md](../../QUALITY.md), while preserving local report/user changes.
