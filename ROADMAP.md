# Roadmap

Ideas that are recorded on purpose. Nothing here is promised for a date — the
rule is that a feature is only built when the student asks for it.

## Next

### All-time numbers + streak on the player card

The card shipped with this week's figures only, because `league_xp` is one row per
week and the per-question history is encrypted on the device (the server cannot
read it). All-time answers, average score and a streak need an **aggregate column**
written on every finished quiz (e.g. `portal_users.total_answered`, `total_xp`,
`last_played_on`, `streak_days`) and one RPC that returns them. Nothing about the
card's design changes — it just gets a second line of numbers.

## Later

- **Subject badges**: a small mark on the row when a player passes 80% in a
  subject's chapter set.
- **Class group code**: join a specific class (e.g. `CS-2026-A`) so the league
  can be filtered to classmates only.

## Done

- **2026-12-13** — **deferred quiz-bank startup** (1.13.5): catalog renders from the
  manifest, the selected bank loads on demand, and remaining banks hydrate with at most
  four background workers. Search/review/VS render before hydration and refresh later.
  Full gate: 504 checks, zero failures; deployed phone reload and simulated offline
  catalog checks passed. Timing results are preliminary; see
  [testing evidence](docs/engineering/testing-and-risks.md#startup-performance-evidence).
- **2026-11-13** — **source-faithful ASE question track** (1.12.0): 21 source
  banks / 252 original MCQs across Ch01–09, separated from conceptual practice,
  original English order preserved, disputed keys ungraded, live content v111.
  Tests: `tests/test_source_flow.py` (35), `tests/test_source_content.py` (68),
  pipeline unit tests (56), full portal CI (374 after publish).
- **2026-11-04** — **achievements engine, honors shelf & badge share card** (1.10.0):
  8 tiered badges (bronze/silver/gold/diamond) evaluated from encrypted local
  history and stats, interactive bottom sheet with metallic glow, high-DPI (800x960)
  offline Canvas share card generator with native share support, collapsible
  account settings accordion, public player card honors & streak highlights, and
  quiz finish celebration HUD. Specs: `tests/test_achievements.py` (15 checks),
  `tests/test_achievements_flow.py` (10 checks).
- **2026-10-23** — **public player card v1** (1.7.0): every league row and podium
  slot opens a sheet with the avatar, name, rank, answers, accuracy and the top
  three subjects **for this week**, plus a note that it is weekly. No handle, no
  PIN, no history; the `hidden` rule is inherited from the board. Client-only —
  the board already carried the fields, so no RPC and no schema change. Spec:
  `tests/test_player_card.py` (11 checks).
- **2026-10-23** — the league card no longer mentions the Telegram bot (which
  the app dropped); it says «سجّل حسابك» and opens the sign-up sheet.
