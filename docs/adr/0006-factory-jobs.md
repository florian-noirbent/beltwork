# ADR-0006: Factory job model

- **Status:** Accepted
- **Date:** 2026-12-15
- **Amended:** 2026-12-15 (the wake instant is apart from the instants of `nextChangeAt`,
  Consequences; the wake instant as built by `P3-08`, Context, section 1 and Consequences),
  2026-12-16 (the condition step and the summary of the waits of `P4-07`, section 6 and
  Consequences), 2026-12-16 (the recipes were retuned by roadmap item `P7-12`; see the note after
  the worked examples)
- **Roadmap decision:** none. This record fixes the production rules that roadmap item `P3-01` asks
  for. It applies the refinery part of D3 (one remainder per job) and the MVP limit of one active
  blueprint per factory building (roadmap section 2.2).
- **Supersedes:** none
- **Superseded by:** none

## Context

The refinery and the assembler turn inputs into outputs over time. Production is the half of the
game loop that gives mined resources a use and gives players something to trade (game design
document, sections 4 and 6.2). It must follow the settlement model of ADR-0001 and ADR-0003: a
station is brought to the current time by the pure `simulateStation(state, from, to)` before it is
read or changed, the result does not depend on when or how often a station is settled, and a new
rule adds no event type.

### What exists today

- **No production code.** The in-memory scaffolding (`apps/api/src/factory-jobs`) and its
  unauthenticated `/v1/factories/*` routes were deleted by roadmap item `P0-12`. No API code reads
  `gameconfig/blueprints.json`.
- **A reserved table.** `factory_jobs` (`apps/api/src/db/schema.ts`, described in
  `docs/database.md`) has `station_id`, `factory_building_id`, `blueprint_key`, `selected_at`,
  `due_at`, `cycles_completed`, `target_cycles`, `completed_at` and `idempotency_key`. No code
  reads or writes it.
- **Blueprints in config.** `gameconfig/blueprints.json` defines seven blueprints, four for the
  refinery and three for the assembler. Each has whole-unit `inputs` and `outputs`,
  `base_duration_sec`, `base_power_kw`, `base_heat_hps`, `unlock_prereqs.building_level_min`, and a
  `mode` of `continuous` or `batch`. Every blueprint has exactly one output line. `global_rules`
  names the speed stat (`speed_scaling_stat: "production_speed_multiplier"`) and carries three
  descriptive strings: `continuous_blueprint_behavior`, `batch_blueprint_behavior` and
  `duration_formula`. The schema is `packages/game-config/src/schemas/blueprints.ts`.
- **Factory stats in config.** In `gameconfig/buildings.json` both factories scale
  `production_speed_multiplier` (refinery `1.12` per level, assembler `1.10`). The refinery also
  scales `blueprint_efficiency_multiplier` (`1.02` per level). Until this record, the assembler
  also scaled `queue_slots` (one slot, plus one every three levels), which no rule used.
- **Stat evaluation.** `evaluateStat` (`packages/domain/src/buildings/level-scaling.ts`) computes a
  stat at a level from its `level_scaling` entry.
- **One building of each type.** The unique index `station_buildings_station_type_unique_idx`
  allows one refinery and one assembler per station. Each building has a `slot_index` from 1 to 10,
  unique per station.

### What the design asks for

- MVP acceptance criterion 8: the player selects a blueprint in the refinery or the assembler, runs
  it continuously or for a fixed number of batches, sees inputs, outputs, cycle time and progress,
  and can stop it. Criterion 9: the player sees why a factory is not producing.
- Section 2.2 of the roadmap: one active blueprint per factory building.
- D3: stored amounts are whole units. Refinery efficiency is fractional and keeps one remainder per
  job, so that nothing is lost and settling stays split-invariant.
- D6 and D7 (closed by ADR-0007 in `P4-01`): a power or heat deficit slows factories and never stops
  them, and above storage capacity factories pause while deliveries still arrive.
- GDD section 6.2, before this record: the refinery levels up for efficiency, the assembler for
  speed. The config gives the refinery both stats, and this record applies both (the GDD line is
  updated with it).

### What is planned

All of this is built: every item named here is merged (roadmap status of 2026-12-16).

`P3-02` adds factory cycles to `simulateStation`, `P3-03` reshapes `factory_jobs`, `P3-04` adds the
production commands and routes, `P3-06` the factory panels, `P3-07` the journal entries and `P3-08`
the wake instant of the factory changes (`nextWakeAt`). Phase 4 adds storage capacity and the station efficiency
factor.

Two names must be kept apart in this record. The **output efficiency** is the refinery stat
`blueprint_efficiency_multiplier`: it raises the output of a cycle. The **station efficiency
factor** is `min(power factor, heat factor)` of ADR-0007: it slows cycles down when the station
lacks power or cooling.

## Decision

### 1. A job runs in cycles

A factory job is one blueprint running in one factory building. It runs as a sequence of cycles,
each the same recipe:

- **Start.** At the start of a cycle, all inputs of one cycle are taken from the station inventory
  at once. A cycle never starts with part of its inputs.
- **End.** At the end of the cycle, its outputs are added to the station inventory at once. Nothing
  is added during the cycle.
- **Fixed at start.** Everything that decides the cycle is fixed when it starts and stored on the
  job: the start instant, the duration, and the output efficiency. A change during the cycle (an
  upgrade that completes, a change of the station efficiency factor) applies from the next cycle.
- **No gap.** When a cycle ends and the job can go on, the next cycle starts at the same instant.

`simulateStation` replays cycles in memory, in time order. No database event exists per cycle,
and no new event type is added. The station's single wake event (ADR-0003, section 3) is due at
`nextWakeAt`, which `P3-08` added (see Consequences): a cycle end is a wake instant only when a
batch finishes or a job becomes blocked there.

The level that a cycle uses is the building's level at the cycle start. A building whose upgrade is
running keeps its current level until the upgrade completes, so a factory keeps producing during
its own upgrade, at its old level. A building under construction (level 0, `P2-02`) cannot hold a
job.

### 2. Duration

The duration of a cycle in whole milliseconds is

```text
cycle_duration_ms = ceil(base_duration_sec * 1000 / (speed * station_factor))
```

- `speed` is the building's `production_speed_multiplier` at the cycle's level, the stat named by
  `blueprints.json` `global_rules.speed_scaling_stat`.
- `station_factor` is the station efficiency factor of ADR-0007 at the cycle start. It is 1 until
  Phase 4, and ADR-0007 gives it a floor above zero, so the duration is always finite.
- Rounding up to whole milliseconds makes the stored value an integer and never makes a cycle
  shorter than the formula.

The duration is computed once, at the cycle start, and stored as `cycle_duration_ms`. It is never
computed again for that cycle, so floating-point arithmetic cannot make two settles disagree.

### 3. Output efficiency and the remainder

The output efficiency of a cycle is stored as a whole number of thousandths:

```text
output_permille = round(1000 * efficiency)
```

where `efficiency` is the building's stat named by a new `global_rules.efficiency_scaling_stat`
(`blueprint_efficiency_multiplier`) at the cycle's level, or 1 when the building does not scale
that stat. The assembler does not, so its output permille is always 1000. A refinery at level 3 has
`round(1000 * 1.02^2) = round(1040.4) = 1040`.

Efficiency raises outputs only. Inputs are always the whole amounts of the blueprint.

Each output line of the job carries a remainder in thousandths of a unit, from 0 to 999. At the end
of a cycle, for each output line with blueprint amount `amount`:

```text
total     = amount * output_permille + remainder
added     = floor(total / 1000)
remainder = total mod 1000
```

All of this is integer arithmetic, so the result is exact and the same however the interval is
split. The remainder belongs to the job (D3). When the job ends (a batch completes, the player stops
it), its remainder is dropped. That is less than one unit per output line, and only for a refinery
above level 1. A job that has completed `n` cycles has therefore produced exactly
`floor(n * amount * output_permille / 1000)` units of each output, as long as its output permille
did not change between cycles. This is the conservation rule that the property tests of `P3-02`
check.

### 4. Modes are the player's choice

The player chooses the mode when starting a job, for any blueprint:

- **Continuous.** The job runs cycle after cycle until the player stops it. `target_cycles` is
  empty.
- **Batch.** The job runs `target_cycles` cycles, a whole number of at least 1 chosen by the
  player. When the last cycle ends, the job becomes `completed` and the factory is idle. `P3-04`
  sets an upper bound on the number as a request validation limit (as built, the config value
  `global_rules.max_batch_cycles` of `blueprints.json`).

This follows acceptance criterion 8. The blueprint field `mode` in `blueprints.json` therefore no
longer means anything, and neither do `global_rules.continuous_blueprint_behavior` and
`global_rules.batch_blueprint_behavior`. `P3-02` deletes the three from the config, the schema and
`gameconfig/README.md`, adds `global_rules.efficiency_scaling_stat` with a cross-file check that
some building scales it, and rewrites `global_rules.duration_formula` to the formula of section 2.

### 5. Job states

A factory building has at most one job. The job is in one of three states:

| State       | Meaning                                                                                                                      | Stored cycle fields                                              |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `running`   | A cycle is in progress. Its inputs are already taken.                                                                        | `cycle_started_at`, `cycle_duration_ms`, `cycle_output_permille` |
| `blocked`   | No cycle is in progress because the next one cannot start. `blocked_reason` says why.                                        | empty                                                            |
| `completed` | A batch job ran all its cycles. The job stays so that the panel can show the result, until the player replaces or clears it. | empty                                                            |

A job also stores its blueprint, its mode (`target_cycles`, empty for continuous),
`cycles_completed` and the remainders of section 3. `P3-03` names the columns.

**Blocked reasons.** A job is blocked at a cycle start when the cycle cannot start:

- `storage_full`: the station's storage is over capacity. ADR-0007 defines capacity and use, and
  `P4-02` implemented the check (`factoryStartBlocker` in `packages/domain`). Following D7, the
  check happens only at a cycle start. A cycle that is running always adds its
  outputs, even above capacity.
- `missing_inputs`: the inventory lacks at least one input of one cycle.

When both hold, the reason is `storage_full`, because adding inputs would not let the cycle start.

A lack of power, of cooling or of water is not a blocked state. It lowers the station efficiency
factor, so cycles get longer, and a running factory never stops for it (D6, D17). The factory panel
shows it as a slowdown reason (`P3-06`, `P4-06`).

A blocked job tries again at every later instant at which the station changes (section 6). It
starts as soon as its cycle can start. Between two such instants the inventory does not grow, so no
start blocked by `missing_inputs` can be missed. Storage use can fall between two instants, through
the continuous water consumption of ADR-0007. Whether that fall creates an instant at which a job
blocked by `storage_full` retries is left to ADR-0007. Either way the retry must happen at an
instant that the simulation computes from the state, never at an instant that exists only because
a settle ran then: otherwise the result would depend on when the station is settled.

### 6. Deterministic order at one instant

`simulateStation` processes the instants at which something happens in time order. Several things
can happen at the same instant: two factories finish together, a rig returns as a cycle ends, an
upgrade completes as a factory looks for inputs. At one instant `t` the simulation applies, in this
order:

1. **Level changes.** Constructions and upgrades due at `t` complete.
2. **Arrivals.** Everything that adds to the inventory at `t` is added: the outputs of every cycle
   that ends at `t`, a returning rig's cargo, goods that a freighter brings back. Additions do not
   depend on each other, so their order among themselves does not matter. A batch job whose last
   cycle ends at `t` becomes `completed`. Continuous consumption up to `t` (reactor and life support
   water, ADR-0007) is applied before this step.
3. **Start pass.** Every job that is not `completed` and has no cycle in progress tries to start a
   cycle, one building after the other in ascending `slot_index`. A start takes its inputs at once,
   so a building earlier in the order can leave too little for a later one. Each job that cannot
   start is `blocked` with its reason.
4. **Station factor.** From Phase 4, the station efficiency factor is computed from the state after
   the start pass, and it fixes the duration of every cycle started at `t`. Which cycles start
   depends only on inventory and storage, never on the factor, so this step cannot change step 3.
5. **Conditions.** Added by `P4-07` (ADR-0007, section 9, amended): the conditions that the journal
   reports (the station throttled, storage over capacity, a resource dry, a job blocked) are
   observed from the state after step 4, and a record whose hold has ended closes. This step only
   writes journal entries and condition records, so it cannot change steps 1 to 4.

So a cycle that starts at `t` sees every output that became available at `t` and the levels reached
at `t`. The slot order is visible to the player and does not change while the buildings exist, so a
contention always resolves the same way.

**Commands.** A command is applied at the settle instant (ADR-0003, section 2), after the
simulation has brought the station to it. Every command that changes the inventory, a level or a
job then runs the start pass and step 4 again at the same instant, and, since `P4-07`, step 5.
Starting a job, stopping one or cancelling a construction with its refund may therefore let a
blocked job start at once. As a
result, a stored station state never holds a blocked job that could start.

The same holds for an event handler that changes the inventory as step 4 of its settle instead of
inside `simulateStation`. Until `P5-09` made mining part of the simulation, the handler of a
returning rig credited the cargo in that way, so it ran the start pass like a command. Since then
a rig's cargo comes home inside the simulation, in the step of the cycle ends, so the start pass
of that instant sees it.

### 7. Commands on a job

- **Start** (`PUT .../production`, `P3-04`): the building must be a factory that runs the
  blueprint, at no less than its `building_level_min`. A building whose job is `running` or
  `blocked` refuses the start until the player stops that job (amended on 2026-12-29: a start used
  to stop and replace it). A `completed` job gives way to the new one. The new job then goes through
  the start pass: it is `running` if its first cycle can start at once, and otherwise `blocked`. A
  start is never refused for missing inputs.
- **Stop** (`DELETE .../production`): the job is removed. If a cycle was running, its inputs are
  returned in full and its outputs are not produced. The remainder is dropped (section 3). Stopping
  a `completed` job only clears it.

Nothing is lost on a stop except the remainder: inputs taken by a cycle that did not finish come
back.

### 8. One blueprint per factory, no queue

A factory runs one job at a time and has no queue of orders, as section 2.2 of the roadmap sets for
the MVP. The assembler stat `queue_slots` is deleted from `gameconfig/buildings.json` by this
record. A queue of batch orders can come later as a new stat with its own ADR.

### 9. Worked examples

The examples use the configuration at the date of this record and a station efficiency factor of 1.
Times are given to the millisecond.

**Example 1: one continuous job, the remainder, a block and an unblock.**

A refinery at level 3 runs Metal Plating (`refine_metal_plates`: 10 `metals` in, 6 `metal_plates`
out, 60 seconds) continuously. The station has 45 metals at 10:00:00.000.

- Speed at level 3 is `1.12^2 = 1.2544`. The duration is `ceil(60000 / 1.2544) = ceil(47831.63)`,
  so 47 832 ms.
- Output permille is `round(1000 * 1.02^2) = 1040`. Each cycle adds `6 * 1040 = 6240` thousandths
  plus the remainder.

| Instant      | Event                     | Metals | Plates added | Remainder after | Job                        |
| ------------ | ------------------------- | ------ | ------------ | --------------- | -------------------------- |
| 10:00:00.000 | Start, cycle 1 starts     | 35     |              | 0               | running                    |
| 10:00:47.832 | Cycle 1 ends, 2 starts    | 25     | 6            | 240             | running                    |
| 10:01:35.664 | Cycle 2 ends, 3 starts    | 15     | 6            | 480             | running                    |
| 10:02:23.496 | Cycle 3 ends, 4 starts    | 5      | 6            | 720             | running                    |
| 10:03:11.328 | Cycle 4 ends              | 5      | 6            | 960             | blocked (`missing_inputs`) |
| 10:20:00.000 | A rig returns, +30 metals | 25     |              | 960             | running, cycle 5 starts    |
| 10:20:47.832 | Cycle 5 ends, 6 starts    | 15     | 7            | 200             | running                    |

Cycle 5 adds 7 plates: `6240 + 960 = 7200`, so 7 units and a remainder of 200. After five cycles
the job has produced 31 plates, which is `floor(5 * 6 * 1040 / 1000) = floor(31.2)`. A settle at
10:01:00.000 stores cycle 2 as running from 10:00:47.832 with 47 832 ms and a remainder of 240.
Settling on from there gives the same table, which is the split invariance of ADR-0003. Between
10:03:11.328 and 10:20:00.000 the station has no factory change and no wake for the refinery: the
station's next change is the rig's return.

**Example 2: two chained factories, completion before start at one instant.**

The refinery (slot 3, level 2) runs Polymer Forming (`refine_polymer_parts`: 10
`carbon_materials` in, 7 `polymer_parts` out, 62 seconds) continuously. The assembler is in slot 4
at level 1 and runs a batch of 2 cycles of Emergency Coolant Pack
(`assemble_emergency_coolant_pack`: 6 `polymer_parts` and 10 `water` in, 5 `coolant_cells` out, 95
seconds). At 09:00:00.000 the station has 20 carbon, 0 polymer and 100 water, and the player starts
both jobs.

- Refinery: duration `ceil(62000 / 1.12) = 55 358` ms, output permille `round(1020) = 1020`, so
  `7 * 1020 = 7140` thousandths per cycle.
- Assembler: duration `ceil(95000 / 1) = 95 000` ms, output permille 1000.

| Instant      | Event                                                                                       | Carbon | Polymer | Water | Coolant |
| ------------ | ------------------------------------------------------------------------------------------- | ------ | ------- | ----- | ------- |
| 09:00:00.000 | Refinery cycle 1 starts. Assembler blocked (`missing_inputs`).                              | 10     | 0       | 100   | 0       |
| 09:00:55.358 | Refinery cycle 1 ends (+7, remainder 140). Start pass: refinery cycle 2, assembler cycle 1. | 0      | 1       | 90    | 0       |
| 09:01:50.716 | Refinery cycle 2 ends (+7, remainder 280). Start pass: refinery blocked (`missing_inputs`). | 0      | 8       | 90    | 0       |
| 09:02:30.358 | Assembler cycle 1 ends (+5). Start pass: assembler cycle 2.                                 | 0      | 2       | 80    | 5       |
| 09:04:05.358 | Assembler cycle 2 ends (+5). The batch target is reached: assembler `completed`.            | 0      | 2       | 80    | 10      |

At 09:00:55.358 the refinery's output is added in step 2, before the start pass of step 3, so the
assembler starts at the same instant with the polymer that has just been made. Conservation holds:
20 carbon went into 2 refinery cycles, 14 polymer came out and 12 went into 2 assembler cycles,
leaving 2.

**Example 3: contention at one instant.**

The refinery (slot 3, level 2) has a batch of 1 cycle of Coolant Cell Filling
(`refine_coolant_cells`: 14 `water` and 4 `metals` in, 6 `coolant_cells` out, 90 seconds). The
assembler (slot 4) runs Emergency Coolant Pack continuously. Both are blocked on `missing_inputs`
with 0 water, 50 metals and 30 polymer. At 12:00:00.000 a rig returns with 20 water. In the start
pass the refinery comes first: it takes 14 water and 4 metals and runs for
`ceil(90000 / 1.12) = 80 358` ms. Six water are left, and the assembler, which needs 10, stays
blocked. At 12:01:20.358 the refinery adds `floor(6 * 1020 / 1000) = 6` coolant cells and becomes
`completed`. Its remainder of 120 is dropped with the job.

**Note of 2026-12-16 on the values.** The examples keep the recipes at the date of this record. The
balancing pass (`P7-12`) changed no rule. It doubled every cycle time, so Coolant Cell Filling now
takes 180 seconds, and it retuned Emergency Coolant Pack to 3 polymer and 8 water in, 6 coolant
cells out, in 160 seconds. On the current config, the assembler of example 3 would start with the
6 water that are left only if it needed no more than 6, and it needs 8, so it stays blocked as in
the example. The reasons for the values are in `gameconfig/README.md`.

## Consequences

- **One rule set in one place.** Production is part of `simulateStation` like every other rule. The
  worker is not needed for correct results, and an offline absence of any length is settled by the
  same code (`P3-02`). The property tests of `P3-02` check conservation (section 3), split
  invariance with two chained factories, and that no inventory goes negative.
- **Cost grows with cycles.** Replaying every cycle costs time in proportion to the number of
  cycles in the interval: 30 days of a 60-second blueprint are 43 200 cycles per factory at level
  1, and more at a higher level. `P3-02`
  measures this with a benchmark. It may replace a run of cycles in which nothing else changes by a
  closed-form step, as long as tests show the result equals the cycle-by-cycle replay.
- **The wake event stays rare.** A continuous job with enough inputs causes no wake per cycle.
  `simulateStation` stops at every instant that `nextChangeAt` reports, so `nextChangeAt` reports
  every cycle end, and the wake instant is a second value, `nextWakeAt` (ADR-0003, section 3,
  amended). Amended on 2026-12-15, as `P3-08` built it: the factory terms are quiet, so the wake is
  due at a batch that completes and at a job that becomes blocked, the two factory changes that
  write a journal entry, and at no other cycle end. This text first named a job that will unblock
  because a cycle elsewhere ends as a wake instant too. It is not one: an unblock writes no entry
  and no one outside the station sees it, which is the rule of ADR-0003, section 3, and the block
  that may follow it is a wake instant through its entry. A job that never blocks causes about one
  wake every twelve hours, two wake windows of six hours, on a station that nothing else settles.
- **The journal records changes, not cycles.** Amended on 2026-12-28: the end of a job's first cycle
  is a journal entry too, and so a wake instant, since the guided first session counts it. A batch that completes and a job that becomes
  blocked are journal entries. Each cycle is not (`P3-07`). As built, a job that resumes and
  blocks again writes one entry for each block, so a factory that a slower one feeds writes almost
  one per cycle; `P4-07` summarises them. Amended on 2026-12-16, as `P4-07` built it: a block that
  comes back within 30 minutes of the last wait continues the condition record of the first block
  and writes no entry, so such a factory writes one `warning` when it first blocks and one `info`
  summary once it has not blocked for 30 minutes. A block that continues a record writes no entry,
  so it is not a wake instant either.
- **`factory_jobs` is reshaped by `P3-03`.** It needs `status`, `blocked_reason`,
  `cycle_started_at`, `cycle_duration_ms`, `cycle_output_permille`, `cycles_completed`,
  `target_cycles` and one remainder per output line (`output_remainder`), and at most one row per
  factory building. The roadmap item lists the columns.
- **Config changes in two steps.** This record deletes `queue_slots` from the assembler in
  `gameconfig/buildings.json`. `P3-02` deletes the blueprint `mode` and the two behaviour strings,
  and adds `global_rules.efficiency_scaling_stat`.
- **Phase 4 plugs in at known points.** ADR-0007 defines the station efficiency factor (read at a
  cycle start, after the start pass, section 6) and the storage check that gives `storage_full`.
  Neither changes the cycle model.
- **Every command ends with a start pass.** A command that changes the inventory, a level or a job
  must run the start pass before it saves. Forgetting it would leave a blocked job that could run,
  and the next settle would start it later than it should. `P3-02` provides the start pass as one
  domain function that commands call.
- **Known gaps.** A remainder is dropped when its job ends (section 3). A job too short to collect a
  whole unit therefore gets nothing from the output efficiency: at refinery level 2 (1020 permille),
  Metal Plating adds its first extra plate at the end of cycle 9. A deployment that changes a
  blueprint's inputs or outputs while a cycle runs gives that cycle its inputs from the old config
  and its outputs from the new one. Before the first public deployment (`P8-07`) development data
  may be wiped instead (D16). A blueprint removed from config while a job uses it has no rule of its
  own: the settle removes such a job after it loads the station and before it simulates it
  (`removeUnrunnableFactoryJobs`, written by `P3-02` and called since `P3-03`). The inputs of its
  running cycle cannot be returned, because the job does not store them and the recipe is gone.

## Alternatives considered

- **Continuous flow instead of cycles.** Inputs drain and outputs fill at a rate, with no cycle.
  Rejected: amounts are whole units (D3), so every resource would need a remainder, and the player
  could not see a cycle, its inputs and its progress as criterion 8 asks.
- **Inputs and outputs both at cycle end.** Rejected: a cycle could then run without its inputs,
  and two factories that share an input would both run and fail at the end. Taking inputs at the
  start makes a running cycle certain to finish.
- **Duration computed again when the station factor changes.** Rejected: the cycle end would move
  whenever the station's power or heat changed, every change would need to recompute every running
  cycle, and the stored end instant could not be trusted by `nextChangeAt`. Fixing the duration at
  start costs at most one cycle of delay before a change shows.
- **Mode fixed by the blueprint.** The config had a `mode` per blueprint. Rejected: criterion 8 lets
  the player choose continuous or a number of batches, and a fixed mode would make two blueprints
  that differ only in mode.
- **Contention resolved by building `id` or by the longest-waiting job.** The `id` is a random UUID
  that the player cannot see. The longest-waiting job is fairer, but needs one more stored instant
  per job and is harder to explain. The slot order is stable and visible.
- **A remainder per building and resource that outlives jobs.** It would keep the fraction across
  jobs, but needs state on the building that outlives every job and a map of resources. It saves
  less than one unit per job, and D3 places the remainder on the job.
- **Floating-point remainder.** Rejected: a stored double invites rounding drift and does not fit
  D3. Thousandths in integers are exact.
- **Production paused during the factory's own upgrade.** A building could stop working while it
  upgrades. Rejected for the MVP: it would add a stop to a cozy game for no decision of the
  player's, and the construction queue (D4) already makes upgrades a choice.
- **`queue_slots` as a queue of batch orders.** Rejected for the MVP: section 2.2 allows one active
  blueprint per factory, and a queue adds an order list, its commands and its panel for a gain that
  the player can get by coming back.
