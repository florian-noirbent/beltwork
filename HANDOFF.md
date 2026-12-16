# Handoff: state of the Beltwork MVP work (2026-12-16)

This file is for the agent that takes over the roadmap. It records what is true right now and what
the roadmap (`docs/roadmap.md`) does not already say. Read `AGENT.md` first, then the roadmap
sections 3 (engineering standards) and 4 (decisions), then this file.

The owner's standing goal: turn the POC into an MVP by working through the roadmap, one focused PR
per item. This is a portfolio project, so correctness, SOLID and DRY, tests, and documentation that
is exactly true matter more than speed. A little overengineering is fine. Stop only for decisions
that change the game's direction.

## 1. Where the roadmap stands

Merged on `master` (PRs #26 to #89, plus #95): every item of phases 0 to 3, every item of
phases 4 to 6 except P4-07, P6-18 and P6-09, and P7-04 of phase 7. Section 6 lists what is left. The last merges were waves 13 to 15 (#75 to #89) and #95
(the D22 confirmation).

### Open PRs (wave 16), all reviewed, CI green, mergeable, NOT merged

| PR  | Branch                     | Item  | Notes                                                                                      |
| --- | -------------------------- | ----- | ------------------------------------------------------------------------------------------ |
| #90 | `feat/contract-routes`     | P6-18 | Contract routes and delivery commit. Migration `0024`.                                     |
| #91 | `feat/balancing-pass`      | P7-12 | First iteration of all content values (79 changes, listed in the PR body).                 |
| #92 | `feat/wallet-ui`           | P7-05 | Wallet header, ledger list, Trade Dock panel, Sell shortcut.                               |
| #93 | `feat/constraint-warnings` | P4-07 | Condition records and journal warnings. Migration renumbered to `0025` after #90's `0024`. |
| #94 | `feat/leaderboard`         | P7-08 | Net worth leaderboard. Adds ADR-0012 with status **Proposed**.                             |

These five were reviewed by an Opus agent, not by Fable (see section 2). Each review's fixes are
pushed on its branch.

**Merge order** (the owner forwarded this): #92, then #94, then #90, then #93 with its migration
renumbered to `0025`, and #91 last, because it rewrites test expectations that pin config values
across the others. After each merge, merge `master` into the next branch, run `npm ci`,
`npm run check` and the API DB tests, then push and wait for CI.

- **#90 and #93 both added `apps/api/drizzle/0024_*`** (done: #93's migration was renumbered to
  `0025_station_conditions.sql`, its backfill kept, when `master` was merged into it) and both
  touch `schema.ts`, the station snapshot, the journal and `station-journal-records.ts`. To
  renumber the second one: save its hand-written SQL if any,
  `git checkout origin/master -- apps/api/drizzle`, then
  `npm run db:generate -w @beltwork/api -- --name <name>`, put back any hand-written SQL (the #93
  migration backfills `station_conditions` for jobs already blocked; keep that), check that a
  second generate reports no changes, and update every reference to the old number (docs, roadmap,
  `db/migrations.test.ts` seed points).
- **#91 after the others:** its new values change power, water, storage, build time and contract
  figures. Tests added by #90, #92, #93 and #94 that pin config numbers will need their expected
  values updated after the merge. Recompute them; do not weaken them.
- **#94** adds ADR-0012 as "Proposed". The owner has not accepted it yet (see section 3).

## 2. The review process and the Fable limit

The owner's instruction: build each item with an implementation agent, have a **Fable** subagent
review each PR (it fixes what it finds, runs the checks, pushes, reports), then merge when ready.
Waves 1 to 15 followed that. Fable became unavailable until **2026-12-20 20:00 UTC**, so wave 16
was reviewed by Opus instead.

A decision card asked the owner whether to (a) keep merging with Opus reviews and have Fable audit
them after Dec 20, (b) hold merges until Fable is back, or (c) pause. **It was not answered** before
the owner stopped the work, so the wave 16 PRs are unmerged. Ask the owner which they want.

Commit trailers: implementation commits end with
`Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` and a `Claude-Session:` line. Fable
reviewers used `Co-Authored-By: Claude Fable 5.2`. Both are accepted. Use your own attribution.

## 3. Open owner questions (not in the roadmap)

None of these blocks work. They came up in reviews. Several are recorded as "Input for P7-12"
in the roadmap; the rest are only here.

1. **Wave 16 review card**: see section 2.
2. **ADR-0012 (#94)**: accept it, and decide whether a net worth board belongs in the MVP (MVP
   criterion 21 names only the contract leaderboards). Buying below base value raises net worth
   (water at Tranquility Relay asks about 84 against a base value of 100); acceptable or not?
3. **Leaderboard staleness**: the board reads stations as last settled, so factory output can take
   up to about 12 hours to show. The alternative (simulate every station per refresh) is rejected
   in ADR-0012 on cost.
4. **Slowdown reason of a running factory job** (P4-06): the panel describes the next cycle, so
   it can say "not at full speed" while the running cycle is at full speed. Fixing it means
   storing the factor or reason on the cycle.
5. **Station scan guarantee** (P5-04): built as config, off by default. P7-12 recommends turning
   it on with `min_asteroids` 1; the value in #91 still leaves it off.
6. **Contract budgets**: per template (as built: a first contract asks for 555 station parts or
   430 rig kits per daily active player since P8-08, and both pay 8,100,000 credits together, as
   since P7-12) or for both contracts together.
   P7-12 recommends per template.
7. **P7-12 recommendations** (in `gameconfig/README.md` on #91): keep the D14 core without
   radiators (radiators are a first-session step instead); credits need a renewable sink; hub-only
   goods need a rule for stock that comes back; size hub stocks to player count in P8-08; mining
   is the casual limiter by design.
8. **Smaller UI points**: no confirmation on cancelling a construction (full refund); the Sell
   shortcut picks the highest bid and ignores distance; the wallet reloads on every station reload
   (one small extra request per factory cycle; adding balances to the snapshot would remove it);
   the market page polls every 10 s; the contract leaderboard uses an offset cursor that can shift
   by a row while a contract is open; the contract quote does not check freighters, cargo or
   inventory.
9. **P4-07 (#93)**: whether the 30-minute hold of a condition should move from a code constant to
   the config.

## 4. Decisions settled outside the roadmap text

- **D22 (Trade Dock required to trade)**: confirmed by the owner on 2026-12-16 (#95).
- **All content values are config** (owner, 2026-12-15): D34 (does a rig launch need power), the
  commission floor, hub-only goods and the sink/faucet target are config keys. P7-12 set them in
  #91: `launch_power_check` true, no hub-only goods, `min_commission_rate` 0.03,
  `sink_faucet_target` 400 to 1000.
- The config files in `gameconfig/` are the reference for content; there is no separate content
  document.

## 5. Known follow-ups not yet in any roadmap item

- `DrizzleStationWakeSchedule.schedule` calls `new Date(dueAt)` with no bound. A far-future wake
  instant (a huge water stock) may fail the same way `dry_at` did before P4-06 (`toDryAt` and
  `toContractInstant` now send `null` past the representable range). Untested.
- **Idempotent replays across a deploy**: a stored response from before a contract change fails
  the response schema on replay and answers 500 until the key expires. Accepted before the MVP and
  documented in `docs/route.md`.
- **Simulation benchmark** (30 days, 50 ms limit) is not part of `npm run check` and fails under
  machine load on master too (51 to 80 ms under load, about 13 to 38 ms when quiet). P4-07 makes
  settles about 12 to 15% slower.
- **Weekly contract creation**: two creators of adjacent weeks running at once (only with clock
  skew across a boundary) can both succeed. Closing it needs a creation-wide advisory lock, a new
  step in the ADR-0003 order.
- The web build prints Vite's over-500 kB chunk warning since P7-04 (514.79 kB).
- `components/station/WalletBalance.tsx` imports `formatCredits` from `pages/market/marketFormat`
  (a shared component depending on a page module). Move the formatter to `components/`.
- P8-01's objective list should have the player build radiators before the refinery (P4-08
  input). Since P7-12 the refinery requires `radiators:1`, so the order is enforced and the first
  plates are no longer made at a quarter of full speed; the objectives should still name it.

## 6. What remains after wave 16

Ready once wave 16 merges: P6-09 (concurrency and invariant suite), P7-09 (hubs on the map),
P7-10 (contracts page), P7-07 (market abuse guards), P7-13 (review of the balancing pass against
design references, by an agent that did not write P7-12), P8-01, P8-02, P8-04, P8-06, P8-10.
Then P7-11, P7-06, P8-03, P8-07, P8-08, and P8-09 (final documentation) last.

## 7. Working setup that is not in the repo

The previous agent ran in a container that will be discarded. What it used:

- Node 26 (the repo requires it) and PostgreSQL 16 on `localhost:5432` (postgres/postgres). The
  local `apps/api/.env` is not committed; tests take `DATABASE_URL`, `DATABASE_URL_TEST`,
  `NODE_ENV=test` and `RUN_DB_TESTS=1`.
- One git worktree and one pair of databases (`beltwork_<item>`, `beltwork_test_<item>`) per
  parallel agent, so tests never share a database.
- Per item: implement, push the branch, review (fix, check, push), open the PR assigned to the
  owner, merge `master` into the branch, check again, wait for the 7 CI checks, merge (merge
  commit, not squash), then the next PR.
- Migration numbers collide when parallel branches each add one; the branch that merges second
  renumbers (section 1).
- The domain error codes table in `packages/domain` must be mirrored in
  `apps/api/src/errors/domain-error.ts`.
