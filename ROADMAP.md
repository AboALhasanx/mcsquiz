# Roadmap

Ideas that are recorded on purpose. Nothing here is promised for a date — the
rule is that a feature is only built when the student asks for it.

## Current stage

MCSQuiz is a free MVP being used to learn from real study sessions. The current
focus is improving question quality and making the very small owner/admin workflow
clearer. Ideas below are not commitments or scheduled work.

The checked-in catalog snapshot inspected on 2026-12-15 contains six subjects,
393 bank/catalog entries, and 4,196 listed questions. These are local generated
bundle counts, **not a live Supabase count**; the content Vault remains the source
of truth. See [architecture and content ownership](docs/engineering/architecture.md).

## Near-term ideas

- [Single-owner admin dashboard](https://github.com/AboALhasanx/mcsquiz/issues/1)
- [Question quality and review workflow](https://github.com/AboALhasanx/mcsquiz/issues/2)
- [Secure internal AI infrastructure](https://github.com/AboALhasanx/mcsquiz/issues/3)

## Later ideas — not scheduled

### Student study experience

- [Study planning and exam preparation](https://github.com/AboALhasanx/mcsquiz/issues/4)
- [Concept-level mastery map](https://github.com/AboALhasanx/mcsquiz/issues/5)

### Academic and content workflows

- [Content Studio and publishing workflow](https://github.com/AboALhasanx/mcsquiz/issues/6)
- [Instructor assignments and exams](https://github.com/AboALhasanx/mcsquiz/issues/7)
- [Universities, departments, and cohorts](https://github.com/AboALhasanx/mcsquiz/issues/8)

### Community and sustainability

- [Teams, tournaments, and social challenges](https://github.com/AboALhasanx/mcsquiz/issues/9)
- [Student/content AI features](https://github.com/AboALhasanx/mcsquiz/issues/10)
- [Subscription and paid-access research](https://github.com/AboALhasanx/mcsquiz/issues/11)

All future proposals are grouped under the repository's
[`future` issue label](https://github.com/AboALhasanx/mcsquiz/issues?q=label%3Afuture).
The existing review, weak-question practice, weekly/all-time league, achievements,
and VS features should be extended rather than rebuilt.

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
