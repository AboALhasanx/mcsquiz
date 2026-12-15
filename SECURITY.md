# Security

This app holds a small amount of personal data (a handle, a display name, an avatar,
the quiz history and the saved questions) for the student and their classmates. There is
no email, no phone number, no location and no third-party analytics. The notes below say
what is protected, what is **not**, and what to do when something goes wrong.

## What protects what

| Asset | How it is protected |
|---|---|
| The PIN | Supabase stores a salted SHA-256 hash; while signed in, the client also stores the four-digit PIN in browser `localStorage` (`portal_pin_v1`) and sends it over HTTPS to account RPCs. It is removed on sign-out, but is accessible to the browser profile |
| Changing the PIN | `portal_change_pin` (`db/005_change_pin.sql`) requires the current PIN, rotates the salt, and counts a wrong try exactly like a failed login (5 per account, 100 per address) — a change attempt can never guess faster than the login form |
| Brute force | `portal_login` counts failures: 5 wrong tries lock one account for 5 minutes, 100 wrong tries lock one address for 10 minutes (`db/004_rate_limit_tuning.sql`) |
| Rate-limit internals | the attempt-ledger helpers are callable only by the account RPCs, not directly through the Data API (`db/008_restrict_rate_limit_helpers.sql`) |
| Study history and saved questions | browser `localStorage` is plaintext, not encrypted at rest. Supabase sync encrypts its bundle client-side with AES-GCM when Web Crypto and the PIN are available; Telegram CloudStorage does not use this encryption path. See [`docs/engineering/security-and-data.md`](docs/engineering/security-and-data.md) for derivation details |
| The personal rows | `portal_data` and the league writes are scoped by row: a request only reaches the row the client claims (`db/003_rls_scope.sql`) |
| The profile table | `portal_users` has no public policy at all; the app only reaches it through `SECURITY DEFINER` functions |
| The account creation | handled by `portal_login`, which hashes before it returns |
| VS room capabilities | `db/012_vs_room_security.sql` is applied to the hosted project; per-player bearer-token hashes protect room RPCs and direct table reads are revoked |
| The transport | HTTPS only; the service worker refuses to cache anything but its own origin. The app still uses Supabase and Telegram-related services |
| The runtime | the Supabase client and UI libraries are self-hosted (no runtime library CDN); the app still communicates with Supabase and Telegram-related services. A strict `Content-Security-Policy` is in `vercel.json` |
| The crash reports | `/api/log` receives a short line (message, file, version). Never a handle, a question or a token |

## What is **not** protected — read this before trusting it

- **Browser-local study data is not encrypted at rest.** Anyone with access to the
  browser profile or same-origin script execution can read it. The encrypted Supabase
  backup does not protect the local copy or the Telegram CloudStorage path.
- **The PIN is four digits and is stored locally while signed in.** Rate limits make
  guessing slow, not impossible. Do not treat the PIN or local browser storage as a
  high-security credential vault.
- **The `x-portal-user` header is client-asserted.** RLS scoping stops the "read every
  row" access, but a caller that claims someone else's id can still reach *their* row.
  Supabase sync payloads are encrypted client-side, but local browser state is not.
  A signed per-device token would be the stronger design.
- **The league board is public to read.** It shows a name, an avatar, a score and a
  subject breakdown. That is the point of a league, but it means the class can see each
  other's names.
- **Live-room security and the matching client are deployed.** Migration 012 revokes direct `vs_rooms` reads and
  requires per-room bearer tokens for the room RPCs. A token authorizes a seat,
  not the identity or display name claimed when that seat is first taken.
  Realtime messages are not authenticated by the room RPCs; result and forfeit
  notifications trigger a server read rather than supplying the final score.
  The deployment's static shell endpoints returned version `1.16.1`; live
  two-player Realtime behavior has not been verified. Supabase's advisor reports
  generic anon/authenticated `SECURITY DEFINER` warnings for these token-checked
  wrappers; check detailed findings rather than treating them as a clean scan.
- **There is no recovery.** If the PIN is forgotten, the data cannot be decrypted: the
  key is derived from it. A lost PIN means a new account and a fresh start.

## How the pieces are implemented

| Concern | Where |
|---|---|
| hashed PIN, rate limit, account deletion | `db/001_security_hardening.sql`, `db/002_login_rate_limit.sql`, `db/004_rate_limit_tuning.sql`, `db/008_restrict_rate_limit_helpers.sql` |
| changing the PIN | `db/005_change_pin.sql` (`portal_change_pin`) |
| row scoping | `db/003_rls_scope.sql` |
| encryption + merge | `js/cloud.js` (`personalKey`, `encryptBundle`, `decryptBundle`, `mergeBundles`) |
| the client identity header | `js/cloud.js` (`sbClient`), `js/league.js` (`client`) |
| headers and cache policy | `vercel.json` |
| the checks | `tests/test_security.py`, `tests/test_pin_change.py`, `tools/audit.py` |

Apply a migration with:

```bash
python tools/db_apply.py db/003_rls_scope.sql
```

Every migration is a file in `db/`, applied through the Management API, and it either
runs completely or not at all.

## If something goes wrong

**An account may be compromised** (someone else signed in with a handle and PIN):

1. The owner signs in on a trusted device and opens **حسابي ← حذف حسابي**, entering the
   PIN. That removes the account row, the personal row and the league entries.
2. They sign in again — the handle is free and a fresh account is created.
3. Change the PIN: the salt is regenerated, so the old key can no longer decrypt the old
   payload.

**A device was lost**: sign in on the other device, then delete the account and sign in
again from the lost device's perspective. The old device keeps its local copy until the
next sync, which will be rejected once the account is gone.

**The site looks broken**: the app is a static shell; a broken build is one redeploy
away. After review and the approved gate, deploy the intended project explicitly:
`npx -y vercel@latest deploy --prod --yes --project mcq-portal --verify`. From an
unlinked worktree, omitting `--project` can create a different Vercel project.

## Reporting a problem

The repository and its GitHub issue tracker are public. Product ideas and reproducible
bugs may be filed there; **never include a PIN, account identifier, private diagnostic
log, or student data in a public issue**. For a suspected security vulnerability, contact
the maintainer privately before publishing details. Include what happened, expected
behavior, and app version (**القائمة ← سجل التشخيص** shows the build and recent errors).
The diagnostic log stays on the device unless a crash report is sent.

## Before you trust it with something you care about

Read `00_STUDIO_HUB/guides/QUIZ_BANK_PROTOCOL.md` for the content side, and the
engineering review in `ENGINEERING_REVIEW.md` for the honest state of the project: what
is finished, what is missing, and what would be needed before this could be called
production grade.
