# Competition baseline and change record

## Phase 0 — 2026-11-13 (in progress)

The goal is to improve competition and adaptive virtual opponents without deploying
to Vercel. Production content, accounts and scores are not test fixtures. Do not
change production data to validate this work.

### Before changes

- `python tools/ci.py --fast`: audit clean; zero new errors and warnings.
- Physical Android tablet connected via USB (`adb devices -l`). Opening the installed
  MCSQuiz PWA showed the Arabic catalogue in the accessibility hierarchy. A read-only
  Chrome DevTools connection confirmed the page title `MCSQuiz`, the deployed URL,
  the menu's Arabic accessible label, the presence of the VS menu entry, and an active
  service-worker controller. No competition match was played on the student's profile.
- Port 8081 was occupied by an existing Python server and returned
  `net::ERR_EMPTY_RESPONSE`. A separate server bound to 127.0.0.1:18081 returned HTTP
  200. With the repository's configured Chromium executable and Supabase requests
  blocked, a 402px local guest browser opened the menu and exposed both `التحدي المباشر`
  and `الدوري الأسبوعي`. It navigated to `#/vs` and the lobby became visible; this
  did not start a match. The first bare Playwright launch failed because its default
  headless executable was missing; use the executable configured in `tests/common.py`.
- On the connected tablet, after opening the side drawer, the live PWA accessibility
  hierarchy exposed the same competition menu entries and reported the app installed.
  A subsequent read-only DOM check confirmed the VS menu entry was visible. The tablet
  has an existing account, so no match, league write, sign-out or data reset was used
  as a test.
- Navigating from that existing PWA menu to `#/vs` opened the live VS lobby. The USB
  accessibility tree exposed `التحدي المباشر`, subject/chapter pickers, create-room
  and join-room controls. No room was created and no match was played. This verifies
  the baseline deployed lobby only, not the pending local changes or offline VS.

This is an incomplete baseline, not evidence that scoring, competition flows or
offline play passed. Record the website and local guest flows, exact runtime test
results and all implementation changes below as work proceeds.

## Phase 1 — in progress

- League privacy: a failed visibility lookup previously defaulted to `hidden: false`
  before an upsert. `syncWeek` now aborts on a failed lookup rather than overwriting
  a potentially hidden player. `node tests/test_league_privacy.js` verifies five
  isolated cases, including API errors and rejected network promises. This does not
  change scoring or historical rows, and has not been deployed.
- League disclosure: virtual opponents are labelled in the leaderboard, podium,
  player card, winner banner and share canvas. `tests/test_league_bot_disclosure.py`
  passed 28 isolated checks against local port 18081. The podium itself remains
  aria-hidden; table rows and player cards carry the accessible disclosure.
- Account switching: a local mock reproduced a stale cached league user ID after an
  account change. `invalidateClient()` now clears that ID along with the client; the
  isolated regression asserts the next sync targets the new account and preserves its
  visibility. No real account or production write was used for this verification.
- Offline legend lobby: local code now keeps legend access available offline and
  disables online room actions. An isolated browser observed the lobby, five legend
  controls and disabled room buttons while offline. After correcting test setup for
  Playwright and the first-visit tour, `python tests/test_vs_offline_competition.py`
  passed a full five-round duel using a disposable warmed browser page with service
  workers blocked. A cold start through the installed PWA has not been tested.
- Tablet local build: USB reverse forwarded port 18081; a separate tab on the tablet
  opened the local origin without changing the installed production PWA. With the
  tab's `navigator.onLine` overridden to false and Supabase requests blocked, the
  offline lobby showed five legends, disabled live-room creation, and completed five
  rounds with the result visible. This simulates the offline state; it is not an
  airplane-mode test or a cold-start installed-PWA test.

## Phase 2 — bot engine (local)

- Score-gap rubber-banding replaced the 250/350-point step rules with a continuous
  curve (`0.085 * tanh(gap / 900)`), so one answer no longer produces an 8–9 point
  accuracy cliff.
- Late-round clutch now has diminishing returns instead of adding its full bonus, so
  accurate legends no longer collapse onto the same 96% wall. `node
  tests/test_bot_competition.js` checks continuity (max 300-point step 0.0322),
  archetype separation in the deciding round (0.870 vs 0.853) and timing/accuracy
  bounds for every legend. These are tuned heuristics, not a trained model.

## Phase 3 — adaptive opponent (wired locally, session-only)

- `js/vs_adaptive.js` is now wired into `js/vs_ui.js`: a profile per subject is created
  at duel start, the bounded offset is applied to that legend's accuracy for the
  match, and the outcome is recorded after the result screen. No storage, cookie or
  network write; the profile is dropped on reload or when the local owner changes.
  The module was added to the service-worker precache (343 entries).
- Evidence: `node tests/test_vs_adaptive.js` (200 checks) and
  `python tests/test_vs_adaptive_integration.py`, which proves the offset reaches
  `PortalVSBot.decide` and exactly one outcome is recorded per completed duel.
- Limit: small between-match adjustment only; no claim of predicting ability or
  guaranteeing a win rate.

## Integrated local verification

- `python tests/test_bot_competition.py` → 4 checks, 0 failed.
- `python tests/test_vs_offline_competition.py` → five-round duel passed.
- `python tests/test_vs_adaptive_integration.py` → offset applied, one outcome recorded.
- `python tests/test_league_bot_disclosure.py` → 28 checks, 0 failed.
- `node tests/test_league_privacy.js` → 5 visibility cases + account-switch isolation.
- Safe local suite on port 18081 (18 specs; remote-touching specs excluded):
  **597 checks, 0 failed**. `tests/report.txt` was backed up and restored byte for
  byte (SHA-256 `8AA81E88…BD9535`).
- Tablet-width browser substitute (800×1340, since no physical tablet is available):
  no horizontal overflow on catalogue, arena or league; `PortalVSAdaptive` loaded;
  five legends listed; five-round duel finished with no page errors. The league badge
  needs real/mocked rows, which the disclosure spec covers at phone width.
- Cold start without network through the service worker
  (`python tests/test_offline_cold_start.py`): the catalogue renders from the worker
  cache, a live-room attempt fails visibly instead of hanging, and a five-round legend
  duel completes with no page errors. This is the PWA offline path, not a physical
  device and not a test of an updated installed app.
- Shell bumped to **1.13.0** via `tools/release.py minor` (VERSION, manifest,
  service-worker cache name, `SHELL_VERSION`); precache check reports 343 entries and
  the audit is clean. Nothing was deployed.
- Not verified: an updated installed PWA receiving the new shell, true airplane mode,
  or the deployed build. A cold-start test of this shell cannot be honest without
  deploying it, which the student prohibited.
- Earlier physical-tablet observations in this document were made while the device was
  attached over USB; the student has since indicated no tablet is available, so treat
  device-specific claims as that earlier snapshot only.
- Committed locally and pushed as `cf74998` (no Vercel deploy).

## Later device availability correction — 2026-12-13

The earlier note that no device was available was true for that session only. An Infinix
X6878 was later connected over USB. This did not change the competition baseline above:
the release check only reloaded the deployed PWA, opened one quiz start card without
answering, and verified the catalog under Chrome DevTools offline emulation. No VS match,
league mutation, account action, or airplane-mode test was performed.

## Deeper audit — measured gaps (2026-11-13)

Measured against the 2,533 shipped questions and the current source.

Fixed in this pass:

- Negation trap detection matched 215/2,533 stems (8.5%), of which 112 (4.4%) were
  ordinary prose such as "unreachable" or "program error". Word-bounded negation
  markers plus `wrong`/`incorrect`/`false` now match **115/2,533 (4.5%)**, and
  `tests/test_bot_competition.js` asserts both genuine and non-negation stems.
- The player card printed an accuracy ratio in a subject view by dividing subject
  points by *total* answers. It now shows the honest dash there; table rows already
  did. `tests/test_league_subject_accuracy.py` covers it.

Still open, in priority order (each needs a decision, not just code):

1. **League XP is client-claimed and repeatable.** `weeklyXp` sums `correct` from
   local history with no per-quiz dedupe (`js/league.js`), and the history file is
   user-editable via import, so the board measures repetition as much as skill.
   A fix needs a product rule (best attempt per quiz, decay, or per-day cap) and
   ideally a server-side delta RPC.
2. **Nothing is monotonic.** A second device with a shorter merged history, or a
   history clear, can lower a week that is already ranked, because the upsert blindly
   replaces `xp`. A server-side `greatest(old, new)` is the smallest honest fix.
3. **Ranking windows are truncated before ranking.** The weekly board asks for the
   top 100 rows overall, and the all-time board fetches 500 rows with no ordering, so
   a subject leader below the cut is invisible and all-time totals can vary between
   fetches. Needs an RPC/aggregate, not a bigger client limit.
4. **Legends lead an empty week.** Five virtual rows always merge in, so a brand-new
   week never shows "no one yet", and the fictional duel bonus can move a legend up
   after the student *loses*. Keeping legends is fine; the bonus direction and a
   humans-only view are product choices.
5. **The podium is `aria-hidden`.** Table rows and player cards announce the virtual
   status; the podium badge is visual only.
6. **The gate cannot run as-is here.** `test_accounts`, `test_pin_change`,
   `test_security` and the live-room part of `test_vs` create real accounts/rooms,
   and `run_all.py` deletes `tests/report.txt`. A dedicated local-only runner, or a
   separate test project, is the clean fix.
