# Engineering review — MCSQuiz portal

> **Context:** a free study MVP for the student and classmates. The local generated
> catalog snapshot inspected on 2026-12-15 has six subjects, 393 bank entries and
> 4,196 listed questions; these are not a live content count. It is **not yet a commercial
> product**: no paying users, no SLA, no regulated data. The review still applies the standard
> engineering criteria — a small app can be engineered properly without enterprise weight.

**Standards used**

- **ISO/IEC 25010** product-quality model: functional suitability, performance efficiency,
  compatibility, usability, reliability, security, maintainability, portability.
- **Production-readiness checklists** (Port/Cortex/Atlassian style): failure behaviour, data and
  recovery, observability, security, performance, release and rollback.
- **OWASP ASVS** for the authentication and access-control parts.
- **SemVer + Keep a Changelog**, and a definition of done that a reviewer can check without
  redoing the work.

> **Score status:** the 81 / 100 score and most checklist ratings below are a historical
> assessment from 2026-11-13, not a re-scored review of release 1.16.1. The latest
> dated performance, CI and device evidence is appended at the end; do not treat the old
> score or checklist ratings as current.

## Checklist

Legend: ✅ done · 🟡 partial / acceptable for this project · ❌ missing

### 1. Requirements and scope
| # | Item | Status | Evidence |
|---|---|---|---|
| 1.1 | Written scope and rules, shared with every agent | ✅ | `00_STUDIO_HUB` protocols, `QUIZ_BANK_PROTOCOL.md`, `QUALITY.md` |
| 1.2 | One source of truth per decision | ✅ | content portal + vault notes; session journal |
| 1.3 | Explicit non-goals | 🟡 | commercial concerns openly out of scope; not written as a list |

### 2. Architecture
| # | Item | Status | Evidence |
|---|---|---|---|
| 2.1 | Clear layers (shell / content / identity) | ✅ | static app, Supabase content portal, `cloud.js` identity |
| 2.2 | Offline strategy designed, not accidental | ✅ | SW shell + cached manifest + bundled fallback |
| 2.3 | Modules with single responsibilities | 🟡 | `cloud/league/content/pwa` are separate; **`app.js` is ~4.6k lines** |
| 2.4 | Data contracts versioned | ✅ | schema v2 → v3, content version, fingerprints |

### 3. Code quality and maintainability
| # | Item | Status | Evidence |
|---|---|---|---|
| 3.1 | Naming and structure consistent | ✅ | one style across `js/` |
| 3.2 | No dead code left behind | ✅ | `tools/audit.py` dead-symbol check (0 now) |
| 3.3 | No silent failures on real paths | ✅ | empty catches audited; network swallows now logged |
| 3.4 | Static analysis in the gate | ✅ | `tools/audit.py` with a baseline |
| 3.5 | File sizes manageable | ❌ | `app.js` 176 KB / 4.6k lines — split by screen |

### 4. Testing
| # | Item | Status | Evidence |
|---|---|---|---|
| 4.1 | Automated behaviour suite | ✅ | 504 checks in the release 1.13.5 gate (`tests/run_all.py`) |
| 4.2 | Real-device verification | ✅ | release 1.13.5 reloaded and opened a quiz on an Infinix X6878; offline mode was Chrome DevTools emulation, not airplane mode |
| 4.3 | Runtime leak/zombie audit | ✅ | `tools/audit_runtime.js` (found and fixed two leaks) |
| 4.4 | Regression tests for fixed bugs | 🟡 | leave guard and sync are covered; the two timer leaks are audit-only |
| 4.5 | Security regression suite | ✅ | `tests/test_security.py` (18 checks: rate limit, encryption, row scoping, deletion) |
| 4.6 | Coverage measured | ❌ | no coverage number; tests are scenario-level |
| 4.7 | Performance/load tested | 🟡 | one network-profile comparison and one phone reload; not a controlled benchmark or Lighthouse/load test |

### 5. Security and privacy
| # | Item | Status | Evidence |
|---|---|---|---|
| 5.1 | PIN stored salted and hashed | ✅ | `pin_salt` + SHA-256 (`extensions.digest`) |
| 5.2 | Service key never ships to the browser | ✅ | publishable key only; agent-side writes |
| 5.3 | Content read-only for anon | ✅ | `content_banks`/`content_meta` SELECT only |
| 5.4 | Profile and link tables not publicly readable | ✅ | policies dropped (the pin hashes were exposed before) |
| 5.5 | Server-verified session | 🟡 | the client header is asserted, not proven; the payload is encrypted, so a forged header only reaches unreadable bytes |
| 5.6 | Personal data protected per user | 🟡 | `portal_data` and league writes are scoped to a client-asserted identity, not a strong authenticated session (`db/003_rls_scope.sql`) |
| 5.7 | Login rate limiting / lockout | ✅ | 5 wrong tries lock an account for 5 min, 100 lock an address for 10 min (`db/004_rate_limit_tuning.sql`) |
| 5.8 | Security headers (CSP, etc.) | ✅ | strict CSP, nosniff, referrer and permissions policy in `vercel.json` |
| 5.9 | Secrets out of git | ✅ | none committed; token in the local MCP store |
| 5.10 | Personal data encrypted at rest | 🟡 | Browser localStorage is plaintext; Supabase sync encrypts the bundle client-side, while Telegram CloudStorage does not use that encryption path |
| 5.11 | The student can erase their account | ✅ | «حذف حسابي» in the account page, with a PIN confirmation |
| 5.12 | No third-party code at runtime | ✅ | the Supabase client is vendored into `js/vendor/npm/` |

### 6. Data integrity and recovery
| # | Item | Status | Evidence |
|---|---|---|---|
| 6.1 | Multi-device sync cannot lose data | ✅ | merge (union/max), tombstones, server wins ties |
| 6.2 | Local backup / restore | ✅ | export JSON, restore with a validated file |
| 6.3 | Content versioning and rollback of content | ✅ | `content_meta` version, `hide/show`, retired banks |
| 6.4 | Server backup restore exercised | ❌ | relies on the Supabase plan; never rehearsed |

### 7. Reliability and offline
| # | Item | Status | Evidence |
|---|---|---|---|
| 7.1 | Works with no network | ✅ | offline sweep 13/13 on the tablet |
| 7.2 | Honest failure messages | ✅ | "needs internet" for league/sync/share |
| 7.3 | Updates reach a stale device | ✅ | `updateViaCache: none`, foreground check, `?v=` bypass |
| 7.4 | Service-worker update path tested | ✅ | first-visit reload covered by the tour test |

### 8. Usability and accessibility
| # | Item | Status | Evidence |
|---|---|---|---|
| 8.1 | RTL Arabic, mobile first | ✅ | design and tests |
| 8.2 | Labels, skip link, focus rings | ✅ | `test_a11y.py` |
| 8.3 | Empty and error states | ✅ | catalogue, stats, league, notifications |
| 8.4 | Contrast and tap-target audit | ❌ | not measured |
| 8.5 | Screen-reader pass on a device | ❌ | not done |

### 9. Observability and operations
| # | Item | Status | Evidence |
|---|---|---|---|
| 9.1 | On-device debug log | ✅ | `js/debug.js`, drawer log |
| 9.2 | Error reporting off-device | ✅ | `/api/log` (crash lines only, no personal data) |
| 9.3 | Uptime / health check | ✅ | `/api/health` returns the running version |
| 9.4 | Usage metrics | 🟡 | local counters only; no privacy-friendly aggregate |

### 10. CI/CD and release
| # | Item | Status | Evidence |
|---|---|---|---|
| 10.1 | One command gate | ✅ | `python tools/ci.py` (audit + 504 checks at release 1.13.5) |
| 10.2 | SemVer + changelog | ✅ | `VERSION`, `CHANGELOG.md`, `tools/release.py` (1.0.0 → 1.0.2 exercised) |
| 10.3 | CI on push/PR | 🟡 | GitHub remote and workflow are configured; a workflow run for this release was not independently inspected |
| 10.4 | Rollback procedure | 🟡 | Vercel keeps deployments; not documented |
| 10.5 | Deploy automated after green | ❌ | manual `vercel --prod` |
| 10.6 | Migrations as code | ✅ | `db/*.sql` applied by `tools/db_apply.py` (transactional, repeatable) |

### 11. Documentation
| # | Item | Status | Evidence |
|---|---|---|---|
| 11.1 | Quality gates documented | ✅ | `QUALITY.md` |
| 11.2 | Authoring and publishing documented | ✅ | vault protocols |
| 11.3 | Changelog | ✅ | `CHANGELOG.md` |
| 11.4 | Top-level README (run, deploy, arch) | ❌ | missing |
| 11.5 | Database schema/policy doc | ✅ | `SECURITY.md` (what is protected, what is not, the recovery runbook) |
| 11.6 | Top-level README | ✅ | `README.md` (run, gates, release, architecture) |

### 12. Team process
| # | Item | Status | Evidence |
|---|---|---|---|
| 12.1 | Shared session journal | ✅ | `00_STUDIO_HUB/sessions/` |
| 12.2 | Harness registry and sign-in | ✅ | `HARNESS_REGISTRY.md` |
| 12.3 | Review discipline | 🟡 | agent self-review + audits; no second human reviewer |

## Score

Weights are tuned for a personal app shared with classmates (security and testing weigh more
than release automation), and they sum to 100.

| Area | Weight | Points | Why |
|---|---:|---:|---|
| Requirements and scope | 7 | 6.1 | clear protocols; non-goals implicit |
| Architecture | 9 | 6.3 | good layers; one huge file |
| Code quality | 9 | 6.8 | audited and readable; monolith cost |
| Testing | 15 | 13.0 | 139 checks (18 of them security) + device/audits; no coverage or perf |
| Security and privacy | 13 | 10.0 | rate limit, encryption, row scoping, headers, deletion; the session is still client-asserted |
| Data integrity | 9 | 7.2 | merge sync, tombstones, backup; no rehearsal |
| Reliability / offline | 8 | 8.0 | genuinely offline-first |
| Usability / a11y | 8 | 6.5 | solid basics; no contrast/tap/SR pass |
| Observability | 6 | 4.0 | crash reports and a health endpoint; no uptime alerting |
| CI/CD and release | 6 | 4.8 | gate, SemVer and migrations as code; no remote, no auto-deploy |
| Documentation | 6 | 5.6 | README + SECURITY.md + the vault protocols |
| Process | 4 | 3.2 | strong for one developer |
| **Total** | **100** | **81.5** | **81 / 100** |

The missing points were estimated in the 2026-11-13 review and have not been recalculated.
The former claims of no Git remote and no performance data are stale; current CI-run
provenance, a controlled performance baseline, session proof and the single-file front end
still need separate review.

## Release 1.13.5 update — 2026-12-13

- Deferred startup is deployed: manifest-first catalog, on-demand quiz bank, and at most
  four background bank workers. The release gate passed 504 checks; QA cleanup reported
  two synthetic accounts removed.
- On the physical Infinix X6878 PWA, reload showed shell `1.13.5`, an active service
  worker and the catalog; opening a quiz showed its start card without answering.
  Chrome DevTools offline emulation reloaded the cached catalog successfully.
- One pre-release network-profile run showed local-new versus production-old catalog /
  first-quiz times of 2.86/3.87 s vs 49.39/49.79 s (fast), 6.96/7.59 s vs
  51.03/51.19 s (typical), and 20.97/22.76 s vs 62.02/62.18 s (slow). These are
  single-run cross-target measurements and do not establish a precise production
  latency improvement. A later phone reload measured 8.06 s once.
- The first-quiz path had one bank request before readiness, versus 303 observed in the
  prior startup. This proves lower initial request fan-out, not lower eventual transfer
  volume; background hydration still fetches remaining banks.
- Repeat same-target, multi-run cold/warm measurements before setting an SLO or revising
  the historical score. See
  [`docs/engineering/testing-and-risks.md`](docs/engineering/testing-and-risks.md).

## What would move it to ~90

| Fix | Area | Effort | Points |
|---|---|---|---|
| ~~Login rate limit~~ (done: 5 per account, 100 per address) | Security | done | — |
| ~~CSP + security headers~~ (done) | Security | done | — |
| ~~Error reporting + health endpoint~~ (done) | Observability | done | — |
| ~~README + SECURITY.md~~ (done) | Docs | done | — |
| A signed per-device session (the last real security gap) | Security | 2–3 h | +2.0 |
| Push the repo to GitHub and let the committed workflow run | CI/CD | 20 min | +1.0 |
| Split `app.js` by screen (`quiz`, `catalog`, `account`, `stats`) | Architecture | 3–4 h | +1.5 |
| Contrast + tap-target pass, one screen-reader run on the tablet | a11y | 1 h | +1.0 |
| Coverage number in CI (a coverage report for the Python suite and the JS) | Testing | 1 h | +0.5 |
| A scheduled uptime check that writes to the same log | Observability | 45 min | +0.5 |
| Rehearse the restore path (a real backup and a real restore) | Data integrity | 1 h | +0.5 |

## Deliberately out of scope
Paying-user SLAs, on-call rotations, penetration testing, formal change management, HIPAA/GDPR
programmes, load guarantees beyond one class of students. The app is for friends; the checklist
above is the part that still pays off at that scale.
