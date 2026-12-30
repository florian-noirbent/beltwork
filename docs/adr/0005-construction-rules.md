# ADR-0005: Construction rules, one queue slot and no station level

- **Status:** Accepted
- **Date:** 2026-12-15
- **Amended:** 2026-12-16 (extra level costs of roadmap item `P3-09`, section 3 and Consequences),
  2026-12-16 (stat increase costs of roadmap item `P5-07`, section 3 and Consequences)
- **Roadmap decision:** D5 (station level) and D4 (construction queue)
- **Supersedes:** none
- **Superseded by:** none

## Context

`gameconfig/buildings.json` gives every building a construction cost (`base_build_cost`), a
duration (`base_build_time_sec`), a growth curve (`upgrade_curve`), a level cap (`max_level`) and
prerequisites (`unlock_prereqs`). Until Phase 2 the API reads none of them for construction:

- `POST /v1/station/buildings` creates a building at level 1 at once and for free
  (`apps/api/src/services/station.service.ts`).
- `PATCH /v1/station/buildings/:buildingId` starts an upgrade that takes a fixed 60 seconds
  (`BUILDING_UPGRADE_DURATION_MS`), costs nothing and has no level cap. Several buildings of one
  station can upgrade at the same time.
- `unlock_prereqs` had a `station_level_min` next to `buildings_required`, but the game has no
  station level. The game design document (section 6.2) said a building's level is "capped by the
  station level itself".

Phase 2 of the roadmap makes construction cost resources and time. Two questions had to be
settled first: what caps a building's level when there is no station level (roadmap decision D5),
and how many constructions a station may run at once (D4). The owner accepted the recommended
default of D5 on 2026-12-13. D4 only adds a rule that the design document leaves open, and the
roadmap proceeds with its recommended default.

Section 3.1 of the roadmap puts game rules in `packages/domain`, which takes config values as
arguments and reads no clock and no database (architecture section 4.12).

## Decision

### 1. D5: there is no station level

A building's level is capped by its own `max_level` and by the levels of the buildings it
requires (`buildings_required`, written `"<building_id>:<level>"`). Since roadmap item `P4-05`
the life support gate of [ADR-0007](0007-station-constraints.md) adds a third cap on the
upgrade of a factory: its next level may not be above the stat that
`station_constraints.factory_gate_stat` names (`max_factory_level_gate`), at the level of life
support and rounded down. The gate reads levels only, never water. `station_level_min` is removed from
`buildings.json` and from its schema, which now refuses the key.

### 2. D4: one construction job per station

A station runs at most one construction job at a time, as in OGame, so the build order is a real
choice. Constructing a new building and upgrading a built one are both jobs and share the slot.
The slot count, `CONSTRUCTION_QUEUE_SLOTS` (1), is a rule in the domain and not a tuning value in
`gameconfig/`. If a second slot comes later, it comes as an upgrade, and the count then becomes a
building stat in the config.

### 3. Cost and duration of a level

Level `n` is the level a job reaches: level 1 constructs the building, a higher level upgrades it
from `n - 1`.

- Its cost is, for each resource of `base_build_cost`,
  `base_build_cost * cost_multiplier_per_level ^ (n - 1)`, rounded up to a whole unit.
- Its duration is `base_build_time_sec * time_multiplier_per_level ^ (n - 1)`, rounded up to a
  whole second. The domain gives it in milliseconds, like every other domain duration.
- A product within a relative 10^-9 of a whole number counts as that number, so a floating-point
  error such as `100 * 1.1 ** 2 = 121.00000000000001` does not add a unit.
- Both multipliers are at least 1 (the config schema refuses less), so no level costs less or
  builds faster than the one below it.
- A cost holds resources only. Credits are never a building cost (D8).

Amended on 2026-12-16, as roadmap item `P3-09` built it: a building may also give
`level_extra_costs`, a list of costs that its higher levels add to the curve above, so that they
need resources that level 1 does not, such as the assembler's `station_parts`. An entry has a
`from_level` (from 2 to `max_level`), a `cost` and its own `cost_multiplier_per_level` (at least
1). Level `n`, from `from_level` on, adds `cost * cost_multiplier_per_level ^ (n - from_level)`
per resource, rounded up to a whole unit with the same tolerance; below `from_level` it adds
nothing. A resource that the curve and an extra cost both name is summed, each part rounded on
its own. The duration does not change. So no level costs less of any resource than the one below
it, as before, and the rule of D8 covers the extra costs too. The extension changes nothing for a
building without extra costs.

Amended on 2026-12-16, as roadmap item `P5-07` built it: a building may also give
`stat_increase_costs`, a list of costs that only the levels at which one of its stats rises pay,
such as the `rig_kits` of each level of the mining docks that adds a rig slot. An entry has a
`stat` (a stat of the building's own `level_scaling`), a `cost` and a
`cost_multiplier_per_increase` (at least 1). Level `n` pays it when the stat is larger at `n` than
at `n - 1`: the `k`-th such level, counted from level 2, adds
`cost * cost_multiplier_per_increase ^ (k - 1)` per resource, rounded up to a whole unit with the
same tolerance, summed with the other parts like an extra cost. Every other level adds nothing for
it. So, unlike the curve and the extra costs, a stat increase cost is not paid by every level above
the first that pays it, and a level may cost less of its resource than the level below: with the
working values, level 3 of the mining docks costs 4 `rig_kits` and level 4 none. The duration does
not change, and the rule of D8 covers these costs too. A config check refuses an entry whose stat
the building does not scale or that never rises up to `max_level`, since no level would pay it.

### 4. Where the rules live

The rules are pure functions in `packages/domain/src/construction/`: `constructionCost`,
`constructionDurationMs`, `parsePrerequisite`, `isPrerequisiteMet`, `unmetPrerequisites`,
`isConstructionQueueFull`, `allowedFactoryLevel` (the life support gate, `P4-05`) and
`constructionBlockers`. The last one lists every reason why a level may not start, in a fixed
order, with the codes the commands answer: `max_level_reached`, `prerequisite_not_met` (one per
unmet prerequisite), `life_support_level_too_low` (only when the caller gives the gate, which the
upgrade command does for a factory) and `construction_queue_full`. A life support building under
construction allows no factory level, and one being upgraded allows the level it has. A building under
construction has level 0 and so meets no prerequisite. A building being upgraded keeps its level
until the upgrade completes. Prerequisites are checked for every level and not only level 1;
levels never go down, so a built building meets them again unless the config raised them. Since
2026-12-30 a building may also have `upgrade_prereqs`: what a level and those above it require on top
of that. `unmetLevelPrerequisites` joins the two for a level.

### 5. Amendment of 2026-12-28: jobs that wait

A VIP may have jobs waiting behind the running one ([ADR-0016](0016-store-and-vip.md), section 5).
Still one job runs at a time, for every player.

## Consequences

- `P2-03` (build) and `P2-04` (upgrade) call these functions, debit the cost, start the timer and
  turn each blocker into its typed error. `P2-02` stores the status (`constructing`, `idle`,
  `upgrading`) that the queue rule reads. The build command of `P2-03`
  (`packages/domain/src/station/commands/build.ts`) answers the first blocker, then
  `insufficient_resources` when the station does not hold the cost. Level 1 is never above
  `max_level`, which the config schema keeps at 1 or more, so a `max_level_reached` blocker on a
  build is a bug (`invalid_level`). The upgrade command of `P2-04`
  (`packages/domain/src/station/commands/upgrade.ts`) first refuses a building that runs a job of
  its own (`building_under_construction`, `building_already_upgrading`), then answers the first
  blocker of the next level, `max_level_reached` included, then `insufficient_resources`. The
  build command passes no gate: level 1 of a factory needs life support through its
  prerequisites, so a `life_support_level_too_low` blocker on a build is a bug (`invalid_level`).
- The cancel command of `P2-05` (`packages/domain/src/station/commands/cancel.ts`) stops a running
  construction or upgrade and gives back `constructionCost` of the level the job would have
  reached: a construction leaves the station with its building, an upgrade leaves the building at
  its level, and both free the one slot of the queue. The refund is not stored with the job but
  computed again from the config, so it equals the debit as long as the config did not change the
  cost of that level while the job ran. A config change in that window would refund the new cost.
  This is accepted for the MVP: the config changes only with a deployment, a station runs one job
  at a time (D4), so a deployment that changes a cost can misprice at most one refund per station,
  by the difference between the two costs of one level, and no player chooses when a deployment
  happens. Storing the debited cost with the job would close the window at the price of a
  migration and a second source for a number the config already holds; it is the change to make
  if costs ever change without a deployment.
- The snapshot of `P2-03` shows the cost, duration and unmet prerequisites of each construction
  from the same functions as the command, and the snapshot of `P2-04` the same for the next level
  of each building it has (`next_level`), so the panels of `P2-06` need no rule of their own.
- The domain may import only types from `@beltwork/game-config`, so it parses prerequisites with
  its own copy of the pattern that the config schema checks at boot. A malformed prerequisite in
  the domain is therefore a bug, and `parsePrerequisite` throws the domain code
  `invalid_prerequisite`, which the API answers with `500`. An API test
  (`apps/api/src/game-config-construction.test.ts`) checks on the real config that both parsers
  agree and that every level of every building has a whole cost and duration. Since `P3-09` it
  also checks that a station can make every resource of an extra level cost, and the inputs of
  its blueprint in turn, before any building level on the way asks for it, and since `P5-07` the
  same for every resource of a stat increase cost.
- The balancing work (`P2-07`, `P7-12`) tunes `base_build_cost`, `base_build_time_sec`, the
  multipliers and, since `P3-09` and `P5-07`, the `level_extra_costs` and `stat_increase_costs`
  in `buildings.json`. The rules do not
  change when the numbers do.

## Alternatives considered

- **Derive a station level from building levels (D5 b).** It adds a concept the player must learn
  and a second cap that duplicates what `buildings_required` already expresses.
- **A "station core" building (D5 c).** It turns the station level into one more building to
  upgrade, with the same duplication, and every other building would require it.
- **One job per building (D4 b).** The player could upgrade everything at once, so the order of
  construction would not matter and costs would be the only constraint.
- **A queue with several slots (D4 c).** More bookkeeping (ordering, cancelling the middle of a
  queue) for no gain in the MVP. A second slot can come later as an upgrade.
- **Round to the nearest unit or second instead of up.** Rounding up keeps every cost and
  duration at least as large as the formula gives, and a short duration never rounds to zero.
