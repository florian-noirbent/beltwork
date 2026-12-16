# ADR-0007: Power, heat, water and storage model

- **Status:** Accepted
- **Date:** 2026-12-15
- **Amended:** 2026-12-15 (the owner made the power check on a mining launch a config rule, D34,
  section 10), 2026-12-16 (the draw of each rig away of roadmap item `P5-07`, sections 4, 10, 11
  and 12), 2026-12-16 (the values were retuned by roadmap item `P4-08`; see the note after the
  worked examples), 2026-12-16 (the condition records of roadmap item `P4-07`, section 9 and
  Consequences), 2026-12-16 (the balancing pass `P7-12` retuned them again and decided the launch
  check; see the second note after the worked examples)
- **Roadmap decision:** D6 (power and heat model), D7 (storage overflow), D17 (reactor and life
  support without water), and D34 (power check on a mining launch), which this record added as a
  recommended default and which the owner then decided as a config rule. It also fixes the unit of
  the consumption remainder of D3, and it settles the `storage_full` retry that section 5 of
  ADR-0006 leaves open.
- **Supersedes:** none
- **Superseded by:** none

## Context

Phase 4 of the roadmap makes storage, power and heat limit what a station can run, without ever
destroying anything (roadmap section 10). Every rule must fit the settlement model of ADR-0001 and
ADR-0003: the pure `simulateStation(state, from, to)` brings a station to an instant, the result
does not depend on when or how often a station is settled, and a new rule adds a term to
`nextChangeAt`, not an event type. Production follows ADR-0006, which reads a station efficiency
factor at each cycle start and blocks a cycle with `storage_full`, and leaves both to this record.

### What exists today

- **No code reads any of it.** No code in `apps/api`, `apps/web` or `packages/domain` reads a
  power, heat, upkeep or capacity value. The schema comments in
  `packages/game-config/src/schemas/buildings.ts` say "Not simulated yet". The roadmap lists this
  as a gap (section 1.2) and as debt (section 1.3).
- **Two sources for power and heat.** In `gameconfig/buildings.json` every building has
  `power_rules` (`idle_kw`, `active_kw`, `active_kw_scale_per_level`) and `heat_rules` (`idle_hps`,
  `active_hps`, `active_hps_scale_per_level`), where a negative value means generation or
  dissipation. In `gameconfig/blueprints.json` every blueprint has `base_power_kw` and
  `base_heat_hps`. Nothing says whether a factory draws its own `active_kw` or its blueprint's
  `base_power_kw`.
- **Stated twice.** The reactor states its output as `power_rules.active_kw: -120` (scale `1.28`)
  and as the `level_scaling` stat `power_generation_kw` (base `120`, multiplier `1.28`). The
  radiators state their dissipation as `heat_rules.active_hps: -3.6` (scale `1.18`) and as the
  stat `heat_dissipation_hps` (base `3.6`, multiplier `1.18`).
- **Active states that nothing defines.** Storage, life support, scanner and radiators all have an
  `active_kw` and an `active_hps`, but none of them runs a process that has a start and an end. A
  scan is a read of the map, and life support and radiators work all the time.
- **Water upkeep.** `operational_rules.consumes_per_sec` burns `0.05` water per second in the
  reactor and `0.03` in life support. The starting kit (`gameconfig/new-station.json`) holds 100
  water, and a full rig of 600 units from the common asteroid brings back 90. Roadmap item `P4-08`
  retunes these numbers.
- **Capacity.** The storage stat `inventory_capacity_m3` is 60 m3 at level 1 and grows by 40 per
  level. Each resource has a `base_volume_m3` between 0.0007 and 0.004 m3 and a `base_mass_kg`.
  `resources.json` also has an `inventory_model` block that names volume as the primary capacity
  metric and mass as the secondary one. `P4-08` fixes the scale mismatch between the two.
- **Life support gate.** Life support scales `max_factory_level_gate` (1, plus 1 per level), which
  `P4-05` applies to factory upgrades.
- **Remainder.** D3 keeps one remainder per station and resource for continuous consumption, and
  roadmap item `P1-09` adds the column. Neither has been built, and the roadmap gave the unit as
  thousandths of a unit, which this record changes (section 6).

### What the design asks for

- **D6, decided on 2026-12-13.** A power or heat deficit slows factories by `min(1, supply /
demand)` and never stops or destroys anything. The game design document (section 6.2) said that
  factories stop when the station overheats.
- **D7, recommended default.** Soft storage cap: deliveries always arrive, and above capacity
  factories and new launches pause.
- **D17, decided on 2026-12-13.** The reactor and life support burn water at a constant rate. A
  dry reactor still supplies a configured baseline that covers the idle draw, the mining docks and
  one rig, so a player who was away can always recover. Water buys the output above the baseline.
  Dry life support holds factories at the efficiency floor and stops nothing.
- **MVP acceptance criteria 9, 11 and 12.** The player sees why a factory is slow or waiting, sees
  generation against demand, heat against dissipation and storage use against capacity at all
  times, and fixes a deficit by building or upgrading the reactor or the radiators.
- **Pillars.** Cozy hard SF with no sudden failures, and offline progress that never punishes an
  absent player (GDD section 2).

### What is planned

All of this is built: every item named here is merged (roadmap status of 2026-12-16).

`P4-02` implements storage, `P4-03` power and water, `P4-04` heat and the floor, `P4-05` the life
support gate and its water, `P4-06` the status in the API and the UI, `P4-07` the journal entries
and `P4-08` the balance pass. `P5-07` adds a power draw per rig.

## Decision

### 1. What the constraints act on

Power and heat are steady-state balances: at any instant they are computed from the station's
state at that instant, and nothing accumulates over time. They act on one thing: the duration of a
factory cycle, through the station efficiency factor (section 7) that a cycle reads when it starts
(ADR-0006, section 2). They never stop a running cycle, never refuse a construction, and never
slow a rig. The one command they can refuse is a mining launch that the station's power cannot
carry, and only while the config rule of section 10 is on.

Storage acts on two things: a factory cycle does not start while the station is over capacity, and
a mining launch is refused while it is (section 8). Nothing that is under way is ever reduced.

Water acts through the reactor and life support (section 6).

### 2. Building states

Each building is in one of two states at an instant, `idle` or `active`. Which buildings can be
active, and when, follows from what the building does:

| Role                                                              | Building today                                        | Active while                                                  |
| ----------------------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------- |
| Factory: a building that some blueprint names in `building_id`    | refinery, assembler                                   | a cycle of its job is running (ADR-0006, job state `running`) |
| Rig dock: a building with `operational_rules.rig`                 | mining docks                                          | at least one of the station's rigs is away                    |
| Generator: a building that scales the generation stat (section 4) | fusion reactor                                        | it is supplied with water (section 6)                         |
| Every other building                                              | storage, life support, scanner, radiators, Trade Dock | never                                                         |

A rig is away from its launch until its return, recall included. A factory whose job is blocked or
completed, or that has no job, is idle. A building under construction (level 0, `P2-02`) does not
exist for these rules: it draws nothing, produces no heat, generates nothing and consumes nothing.
A building whose upgrade is running counts at its current level until the upgrade completes, as a
factory does in ADR-0006.

### 3. Integer figures

Every figure is computed from config once and stored as a whole number:

- power in watts (W), from the kW values of config, computed at the building's level and rounded
  half up;
- heat in thousandths of a heat unit per second (mhps), from the `hps` values of config, computed
  at the building's level and rounded half up;
- volume in cubic centimetres (cm3), from the m3 values of config. A resource's volume must already
  be a whole number of cm3, and the capacity is rounded down (section 8).

Sums and factors are then integer arithmetic, so two settles of the same state always agree, and
the factors are whole thousandths that the UI shows as they are.

### 4. Power: generation, demand and the power factor

**Generation** `G` is the sum over the generators of:

- the stat named by `station_constraints.power_generation_stat` (`power_generation_kw`) at the
  generator's level, while it is supplied with water;
- its `operational_rules.dry_power_kw`, the D17 baseline, while it is dry (section 6).

**Demand** `D` is the sum over all buildings of their draw:

| Building state     | Draw                                                                                    |
| ------------------ | --------------------------------------------------------------------------------------- |
| any building, idle | `power_rules.idle_kw`                                                                   |
| factory, active    | `base_power_kw` of the running blueprint `* active_kw_scale_per_level ^ (L - 1)`        |
| rig dock, active   | `(power_rules.active_kw + n * active_kw_per_rig) * active_kw_scale_per_level ^ (L - 1)` |
| generator, active  | `power_rules.idle_kw` (a generator has no active draw)                                  |

`L` is the building's level and `n` the number of the station's rigs that are away, at least 1
while the rig dock is active. An active draw replaces the idle draw. It is not added to it.
Amended on 2026-12-16, as roadmap item `P5-07` built it: each rig that is away draws its own power,
the rig dock's new key `power_rules.active_kw_per_rig` (working value 6 kW), scaled by the dock's
level like its own draw. The sum is computed in kW and rounded to whole watts once. Before `P5-07`
the draw was `active_kw * active_kw_scale_per_level ^ (L - 1)` whatever the number of rigs.

The **power factor**, in thousandths, is

```text
power_permille = 1000                                  when D = 0
               = min(1000, floor(1000 * G / D))        otherwise
```

### 5. Heat: production, dissipation and the heat factor

**Heat production** `H` is the sum over all buildings of:

| Building state     | Heat                                                                              |
| ------------------ | --------------------------------------------------------------------------------- |
| any building, idle | `heat_rules.idle_hps`                                                             |
| factory, active    | `base_heat_hps` of the running blueprint `* active_hps_scale_per_level ^ (L - 1)` |
| rig dock, active   | `heat_rules.active_hps * active_hps_scale_per_level ^ (L - 1)`                    |
| generator, active  | `heat_rules.active_hps * active_hps_scale_per_level ^ (L - 1)`                    |

A supplied reactor is active and runs hot. A dry reactor gives only its baseline and produces its
idle heat.

**Dissipation** `R` is the sum over all buildings of the stat named by
`station_constraints.heat_dissipation_stat` (`heat_dissipation_hps`) at their level. Only the
radiators scale it. A station without radiators dissipates nothing.

The **heat factor**, in thousandths, is

```text
heat_permille = 1000                                   when H = 0
              = min(1000, floor(1000 * R / H))         otherwise
```

No heat value is negative. Dissipation exists only as the stat, so the radiators produce no heat of
their own and their `heat_rules.idle_hps` becomes 0 (section 11).

### 6. Water: continuous consumption, the remainder and the dry instant

Every built building with `operational_rules.consumes_per_sec` burns those resources at a constant
rate, whatever the load (D17). Today that is water in the reactor and in life support. A rate in
config must be a whole number of thousandths of a unit per second, so a rate `r` per second burns
exactly `1000 * r` millionths of a unit per millisecond: the reactor burns 50, life support 30, and
a station with both burns 80.

**Fuel.** For each consumed resource the station holds its inventory amount `W` (whole units, D3)
and its consumption remainder `rho` in millionths of a unit, from 0 to 999 999. Together they make
the fuel

```text
F = W * 1 000 000 + rho
```

The remainder is the part of a unit that has already left the inventory and is not burned yet. A
unit leaves the inventory at the first millisecond in which it starts to burn, so the inventory
never shows a unit that is partly burned. Over an interval of `t` milliseconds in which the burning
buildings and their total rate `B` do not change, the burn is

```text
burned = min(F, B * t)        F' = F - burned        W' = floor(F' / 1 000 000)        rho' = F' mod 1 000 000
```

All of this is integer arithmetic on one stored pair, so the result is exact and the same however
the interval is split: burning `t1` and then `t2` gives `min(F, B * (t1 + t2))`, as burning
`t1 + t2` at once does. The unit of the remainder is millionths, not the thousandths that `P1-09`
first planned: a rate of 0.05 per second over an interval that is not a multiple of 20 ms burns a
fraction of a thousandth, which a remainder in thousandths would round away and lose, and then two
splits of one interval would disagree.

When a factory cycle takes the resource as an input, or a construction takes it as a cost, only
whole units of `W` are taken. The remainder is never used for anything but burning.

**Supplied and dry.** A resource is dry when its fuel `F` is zero. A building that consumes
resources is supplied while none of them is dry. The instant at which a resource runs dry is
computed from the state:

```text
dry_at = t0 + ceil(F / B)
```

where `t0` is the instant of the state and `B` the total rate. A resource that nothing burns
(`B = 0`) has no dry instant. The dry instant is a station change: the reactor falls to its
baseline and its heat to idle, and life support goes dry. `nextChangeAt` reports it. When the
resource arrives again (a rig's cargo, an output, a purchase), its fuel is above zero and every
consumer is supplied again at that instant. A dry resource is not burned, so a remainder is
never owed.

**Effects of a dry station (D17).**

- The reactor generates its `dry_power_kw` instead of its generation stat (section 4).
- Life support holds the station efficiency factor at the floor (section 7). It does nothing else:
  the life support gate of `P4-05` depends on its level only.

The reactor and life support burn from the same water, so they run dry at the same instant, and
while life support is built a dry station's factories run at the floor whatever the reactor
baseline. The baseline therefore matters for the power gauge and for the mining launch check of
section 10 while that check is on, and the check is what makes the baseline guarantee that power
never prevents a recovery.

### 7. The station efficiency factor

```text
station_permille = floor_permille                                         when life support is dry
                 = max(floor_permille, min(power_permille, heat_permille)) otherwise
```

`floor_permille` is `round(1000 * station_constraints.efficiency_floor)`. The floor is above zero,
so a cycle always ends. Its working value is 0.25, and `P4-08` tunes it. "Life support" is the
building that scales the stat named by `station_constraints.factory_gate_stat`
(`max_factory_level_gate`).

The station efficiency factor of ADR-0006 is `station_permille / 1000`, so the cycle duration of
ADR-0006, section 2, is

```text
cycle_duration_ms = ceil(base_duration_sec * 1000 * 1000 / (speed * station_permille))
```

It is computed in step 4 of section 6 of ADR-0006, from the state after the start pass, and fixes
every cycle that starts at that instant. A cycle that is running keeps its duration when the
factor changes. Section 9 lists when the factor can change.

**Slowdown reason.** When `station_permille` is below 1000, the factory panel names one reason
(`P4-06`): `no_water` when life support is dry, otherwise `low_power` when `power_permille` is not
above `heat_permille`, and `too_hot` when it is. `P4-06` reads it from the factors of the state
that the station snapshot shows (`stationSlowdownReason`), which are the factors of a cycle that
starts at that instant, so every running or blocked job names the reason of its next cycle.

### 8. Storage: capacity, use and the soft cap (D7)

**Capacity** is the stat named by `station_constraints.storage_capacity_stat`
(`inventory_capacity_m3`) at the storage building's level, in whole cm3, rounded down. A station
without a built storage building has a capacity of zero.

**Use** is the sum over the inventory of `W * volume`, where `volume` is the resource's
`base_volume_m3` in whole cm3. Config refuses a volume that is not a whole number of cm3. Use counts
only what is in the inventory: cargo on a rig or a freighter, inputs held by a running cycle, and
the remainder of section 6 do not count. Mass is not a constraint, so `inventory_model` loses its
meaning (section 11).

The station is **over capacity** when `use > capacity`. Exactly full is not over. That one
comparison is the whole rule:

- **A factory cycle does not start while the station is over capacity.** The start pass of
  ADR-0006 checks it for each job when the job's turn comes, in slot order, before the job takes
  its inputs. A job that cannot start for that reason is `blocked` with `storage_full`. A cycle
  that is running always adds its outputs, even above capacity.
- **A mining launch is refused while the station is over capacity**, with the error
  `storage_full` (`P4-02`). A purchase at a hub gets the same check (`P6-05`).
- **Everything else arrives in full.** A rig's cargo, the outputs of a cycle, goods bought at a hub
  and the refund of a cancelled construction are always added, whatever the use. Nothing is lost
  or reduced.

**The `storage_full` retry.** Section 5 of ADR-0006 leaves open whether a fall of use through
continuous consumption is an instant at which a blocked job retries. It is. The instant at which
burning brings the station to capacity or below is computed from the state, so it is a station
change like the dry instant, and `nextChangeAt` reports it whenever the station is over capacity.
Without it a job could wait days after its reason was gone, which the game design document rules
out ("it starts by itself as soon as the reason is gone", section 6.3), and a stored state could
hold a blocked job that could start, which ADR-0006 forbids. The retry never happens at an instant
that exists only because a settle ran then.

For a consumed resource with volume `v`, burn rate `B` and fuel `F`, let `U_rest` be the use of
everything except that resource. The station is no longer over capacity once `W` is at most

```text
W_max = floor((capacity - U_rest) / v)
```

If `W_max` is negative, burning alone cannot help and there is no such instant. Otherwise `W` is
above `W_max`, and the instant is the first millisecond at which `floor(F' / 1 000 000)` is at most
`W_max`:

```text
fits_at = t0 + floor((F - (W_max + 1) * 1 000 000) / B) + 1
```

Today only water is consumed, so this formula is the whole computation. With several consumed
resources the formula for one resource is not enough, because they bring the use down together: use
falls each time one of them loses a whole unit, and the fits instant is the first of those instants
at which the use is at most the capacity. `P4-03` implements that search for any number of
consumed resources (`fitsAfterMs` in `packages/domain/src/station/water.ts`), and for one resource
it gives this formula.

### 9. Instants and order

The constraints add two kinds of instants to those of ADR-0006, section 6, and `nextChangeAt`
reports both:

- the **dry instant** of a consumed resource (section 6);
- the **fits instant** at which burning brings an over-capacity station to capacity (section 8).

Continuous consumption up to an instant `t` is applied before step 2 of section 6 of ADR-0006, as
that section already states. At a dry instant or a fits instant the steps of that section run
like at any other instant. The power, heat and station factors are not instants of their own: they
change only when a building's level, a building's state or the supply changes, which all happen at
instants the simulation already processes (a level change, a cycle start or end, a rig launch or
return, an arrival, a dry instant). A factor is read only at a cycle start, so between two instants
nothing depends on it.

Amended on 2026-12-16, as roadmap item `P4-07` built it: the journal reports the constraints as
conditions. A fifth step, `conditions`, runs at every instant after the station factor and looks at
four conditions: the factor below full speed while a factory job is not completed, the station over
capacity, a burned resource dry (one condition per resource) and a factory job blocked (ADR-0006,
section 5). The station keeps a record per condition (`StationState.conditions`). A condition that
begins opens its record and writes a `warning` entry. One that clears marks its record cleared and
writes nothing. One that comes back within the hold, 30 minutes (`STATION_CONDITION_HOLD_MS`),
continues its record and counts one more occurrence, silently. A record that has stayed cleared for
the whole hold closes at the end of it and writes one `info` entry with the first instant, the last
clearing instant and the count, and a blocked job writes it only when it blocked more than once.
This adds a third kind of instant that `nextChangeAt` reports, the **close instant** of a record.
The step changes nothing that the other steps read, so the outcome of the game is the same with or
without it. The hold is a constant of the code, not a value of the game config, because it decides
only how the journal groups what happened. It is longer than the longest cycle at the efficiency
floor (about 22 minutes since the balancing pass `P7-12`), so the wait between two cycles of a factory that a slower one feeds always
falls within it, and that factory writes one warning and one summary instead of one entry per
cycle.

### 10. Power check on a mining launch (D34, a config rule)

While `station_constraints.launch_power_check` is true, a mining launch is refused with the error
`insufficient_power` when the station's generation is below the **essential demand** that it would
have with the new rig away. The essential demand is the demand of section 4 without the factories:
the draw of every building that is not a factory, with the rig dock active, and, from `P5-07`, the
draw of every rig away including the new one.

Config guarantees that power never keeps a dry station from launching one rig (the storage check of
section 8 still applies): `P4-03` adds a cross-file check, applied while `launch_power_check` is
true, that `dry_power_kw` is at least the largest essential demand that one rig away can cause, which is
the sum of `idle_kw` of every non-factory building except the rig dock, plus the rig dock's active
draw with one rig away at the level at which it draws most (its maximum level, or level 1 when its
scale per level is below 1), which since `P5-07` includes the rig's `active_kw_per_rig`. With the
current config that is `2 + 6 + 4 + 3 + 3 + 0 = 18` kW of idle draw (storage, life support,
scanner, radiators, Trade Dock, reactor) plus `(18 + 6) * 1.11^9 = 61.393` kW, so 79 393 W against
the baseline of 80 000 W. The Trade Dock (`P6-07`) raised it from 61 045 W to 64 045 W, and the
draw per rig (`P5-07`) to 79 393 W.

Until `P5-07` the rig dock's draw did not depend on the number of rigs, so the check never refused
a launch of a station with a built reactor, with water or without. A station without a reactor
generates nothing, so the check refuses its launches; the starter station of D14 (`P2-07`) has a
reactor, so a new player can launch at once (before `P2-07` they had to build one first, as they
built storage). Since `P5-07` it can refuse a second rig to a dry station, or more rigs than a small
reactor carries: with the current config a dry station whose docks are at level 10 needs
`18 + (18 + 2 * 6) * 1.11^9 = 94.741` kW for a second rig, above the 80 kW baseline, so the second
launch is refused, while docks at level 3 need `18 + 30 * 1.11^2 = 54.963` kW and launch both of
their rigs. It never stops a rig that is away.

While `launch_power_check` is false, power refuses no launch and the baseline bound is not checked.
A dry station can then launch any number of rigs, and the reactor baseline has no effect on play
while life support is built (section 6), only on the power gauge.

This record first added the check as the recommended default of the new roadmap decision D34,
because it goes beyond D6, which names only factories, and put it to the owner (roadmap section 4).
**Amendment of 2026-12-15.** The owner answered: "all that these values are configureable and will
be answered by the game design agent that is planned in the roadmap". The check is therefore a
config rule, the boolean `station_constraints.launch_power_check` of `buildings.json`, which
`P4-03` adds with the check and the bound, and `P5-07` extends to the rig's draw. Its working value
is true, the earlier recommendation, and the balancing pass `P7-12` decides it.

### 11. The source of every number

This is the authority table of the roadmap item. "New" keys are added by the item named. Keys
marked for deletion are removed from config, schema and `gameconfig/README.md` by the item named,
which also makes the schema refuse them. After Phase 4 no power or heat key in config is unread.

| Number                                  | Single source                                                                                   | Read by          |
| --------------------------------------- | ----------------------------------------------------------------------------------------------- | ---------------- |
| Power generation (supplied)             | the stat named by `station_constraints.power_generation_stat`: reactor `power_generation_kw`    | `P4-03`          |
| Power generation (dry, D17 baseline)    | new reactor `operational_rules.dry_power_kw`, working value 80                                  | `P4-03`          |
| Idle draw of every building             | `power_rules.idle_kw`                                                                           | `P4-03`          |
| Active draw of a factory                | blueprint `base_power_kw`, scaled by the factory's `power_rules.active_kw_scale_per_level`      | `P4-03`          |
| Active draw of the rig dock             | mining docks `power_rules.active_kw`, scaled by its `active_kw_scale_per_level`                 | `P4-03`          |
| Draw of each rig away                   | new mining docks `power_rules.active_kw_per_rig`, working value 6, scaled the same way          | `P5-07`          |
| Idle heat of every building             | `heat_rules.idle_hps`                                                                           | `P4-04`          |
| Active heat of a factory                | blueprint `base_heat_hps`, scaled by the factory's `heat_rules.active_hps_scale_per_level`      | `P4-04`          |
| Active heat of the rig dock and reactor | their `heat_rules.active_hps`, scaled by their `active_hps_scale_per_level`                     | `P4-04`          |
| Dissipation                             | the stat named by `station_constraints.heat_dissipation_stat`: radiators `heat_dissipation_hps` | `P4-04`          |
| Efficiency floor                        | new `station_constraints.efficiency_floor`, working value 0.25                                  | `P4-04`          |
| Water burn                              | `operational_rules.consumes_per_sec` of the reactor and life support                            | `P4-03`, `P4-05` |
| Life support role                       | the building that scales `station_constraints.factory_gate_stat` (`max_factory_level_gate`)     | `P4-05`          |
| Storage capacity                        | the stat named by `station_constraints.storage_capacity_stat`: storage `inventory_capacity_m3`  | `P4-02`          |
| Power check on a launch (D34)           | new `station_constraints.launch_power_check`, a boolean, working value true                     | `P4-03`          |
| Volume of a unit                        | resource `base_volume_m3`                                                                       | `P4-02`          |

`station_constraints` is a new top-level block of `gameconfig/buildings.json`. It names the stats
the way `asteroids.json` names `rig_slot_stat` and `blueprints.json` names `speed_scaling_stat`, so
no building id is written in code. Each item adds the keys it reads.

Every power and heat key in config today, and what happens to it:

| Building       | `idle_kw`    | `active_kw`            | `active_kw_scale_per_level` | `idle_hps`              | `active_hps`           | `active_hps_scale_per_level` |
| -------------- | ------------ | ---------------------- | --------------------------- | ----------------------- | ---------------------- | ---------------------------- |
| fusion reactor | 0, idle draw | -120, delete (`P4-03`) | 1.28, delete (`P4-03`)      | 0.8, dry heat           | 2.2, supplied heat     | 1.12, used                   |
| storage        | 2, idle draw | 2, delete (`P4-03`)    | 1.05, delete (`P4-03`)      | 0.1, idle heat          | 0.1, delete (`P4-04`)  | 1.03, delete (`P4-04`)       |
| life support   | 6, idle draw | 10, delete (`P4-03`)   | 1.08, delete (`P4-03`)      | 0.4, idle heat          | 0.8, delete (`P4-04`)  | 1.08, delete (`P4-04`)       |
| scanner        | 4, idle draw | 12, delete (`P4-03`)   | 1.09, delete (`P4-03`)      | 0.3, idle heat          | 0.9, delete (`P4-04`)  | 1.08, delete (`P4-04`)       |
| refinery       | 5, idle draw | 24, delete (`P4-03`)   | 1.12, scales blueprint draw | 0.5, idle heat          | 2.4, delete (`P4-04`)  | 1.1, scales blueprint heat   |
| assembler      | 6, idle draw | 30, delete (`P4-03`)   | 1.12, scales blueprint draw | 0.6, idle heat          | 2.7, delete (`P4-04`)  | 1.11, scales blueprint heat  |
| mining docks   | 4, idle draw | 18, active draw        | 1.11, used                  | 0.4, idle heat          | 1.9, active heat       | 1.1, used                    |
| radiators      | 3, idle draw | 8, delete (`P4-03`)    | 1.06, delete (`P4-03`)      | -1, becomes 0 (`P4-04`) | -3.6, delete (`P4-04`) | 1.18, delete (`P4-04`)       |

The other power and heat keys:

- `power_generation_kw` (reactor) and `heat_dissipation_hps` (radiators): used, as above.
- `base_power_kw` and `base_heat_hps` (every blueprint): used, as above.

So `power_rules.active_kw`, `active_kw_scale_per_level`, `heat_rules.active_hps` and
`active_hps_scale_per_level` become optional in the schema, and every idle and active value must be
zero or more. `P4-03` and `P4-04` add a cross-file check per role: a factory has both scales and no
active value, the rig dock has active values and scales (and, since `P5-07`, `active_kw_per_rig`),
a generator has `active_hps` with its scale and no power active key, and every other building has
none of them.

The storage numbers: `inventory_capacity_m3` and `base_volume_m3` are used (`P4-02`), and
`resources.json` `inventory_model` is deleted by `P4-02`, because this record fixes volume as the
only capacity metric. `base_mass_kg` stays descriptive.

Further config checks: `P4-03` checks that every `consumes_per_sec` rate is a whole number of
thousandths, that each generator consumes something and has `dry_power_kw`, that its generation stat
at level 1 is at least `dry_power_kw` (water never lowers the output), and the baseline bound of
section 10 while `launch_power_check` is true. `P4-02` checks that every volume is a whole number of
cm3. `P4-04` checks that the floor is a whole number of thousandths above 0 and at most 1.

### 12. Worked examples

The examples use the configuration at the date of this record, with the working values
`dry_power_kw: 80` and `efficiency_floor: 0.25`, and the radiators' idle heat at 0.

**Example 1: the factors of one station in seven situations.**

The station has a fusion reactor, storage, scanner, mining docks, life support and radiators at
level 1, unless a row says otherwise, and a refinery at level 1 running Metal Plating
(`refine_metal_plates`: 60 seconds, 16 kW, 1.6 hps). Each row is the state right after a start
pass, so the refinery's cycle is running.

The figures of row a, in W and mhps:

| Building     | State            | Draw   | Heat  |
| ------------ | ---------------- | ------ | ----- |
| reactor      | supplied, active | 0      | 2 200 |
| storage      | idle             | 2 000  | 100   |
| life support | idle             | 6 000  | 400   |
| scanner      | idle             | 4 000  | 300   |
| mining docks | idle             | 4 000  | 400   |
| radiators    | idle             | 3 000  | 0     |
| refinery     | active           | 16 000 | 1 600 |
| **Sum**      |                  | 35 000 | 5 000 |

Generation is 120 000 W and dissipation 3 600 mhps.

| Row | Situation                        | `D` (W) | `G` (W) | Power | `H` (mhps) | `R` (mhps) | Heat | Station | Cycle (ms) |
| --- | -------------------------------- | ------- | ------- | ----- | ---------- | ---------- | ---- | ------- | ---------- |
| a   | as above                         | 35 000  | 120 000 | 1000  | 5 000      | 3 600      | 720  | 720     | 83 334     |
| b   | a rig is away                    | 49 000  | 120 000 | 1000  | 6 500      | 3 600      | 553  | 553     | 108 500    |
| c   | a rig is away, radiators level 3 | 49 000  | 120 000 | 1000  | 6 500      | 5 013      | 771  | 771     | 77 822     |
| d   | radiators level 3                | 35 000  | 120 000 | 1000  | 5 000      | 5 013      | 1000 | 1000    | 60 000     |
| e   | no radiators                     | 32 000  | 120 000 | 1000  | 5 000      | 0          | 0    | 250     | 240 000    |
| f   | water has run out                | 35 000  | 80 000  | 1000  | 3 600      | 3 600      | 1000 | 250     | 240 000    |

- Row a: `floor(1000 * 3 600 / 5 000) = 720`, and the cycle takes
  `ceil(60 * 1000 * 1000 / (1 * 720)) = ceil(83 333.3) = 83 334` ms.
- Row b: the docks are active, so they draw `18 000` W instead of `4 000` and make `1 900` mhps
  instead of `400`. The heat factor is `floor(3 600 000 / 6 500) = 553`. A cycle that was running
  when the rig left keeps its duration. The next one takes `ceil(60 000 000 / 553) = 108 500` ms.
- Rows c and d: radiators at level 3 dissipate `round(3 600 * 1.18^2) = round(5 012.64) = 5 013`
  mhps. That is enough while the rig is home, and not while it is away.
- Row e: without radiators nothing is dissipated, so the station runs at the floor. The radiators'
  idle draw of 3 000 W is gone too.
- Row f: the dry reactor gives its 80 000 W baseline and its idle heat of 800 mhps, so power and
  heat are both covered. Life support is dry, so the station runs at the floor anyway (section 6).

A seventh row shows a power deficit, which the current config reaches only at high factory levels
against a small reactor. Row g has the reactor at level 1, the radiators and the mining docks at
level 10 with a rig away, a refinery at level 10 running Coolant Cell Filling (18 kW, 1.9 hps) and
an assembler at level 10 running Station Part Assembly (28 kW, 2.4 hps). Life support is at level
10, as the gate of `P4-05` requires for these factories, and storage and the scanner are at level 1.
An idle figure does not depend on the level:

- Draw: the refinery `round(18 000 * 1.12^9) = 49 915` W, the assembler
  `round(28 000 * 1.12^9) = 77 646` W, the docks `round(18 000 * 1.11^9) = 46 045` W, and the idle
  draw of storage, life support, scanner and radiators, 15 000 W. `D` is 188 606 W.
- Power factor: `floor(1000 * 120 000 / 188 606) = 636`.
- Heat: the refinery and the docks `round(1 900 * 1.1^9) = 4 480` mhps each, the assembler
  `round(2 400 * 1.11^9) = 6 139`, plus 2 200, 100, 400 and 300. `H` is 18 099 against
  `R = round(3 600 * 1.18^9) = 15 968`, so the heat factor is `floor(15 968 000 / 18 099) = 882`.
- The station factor is `min(636, 882) = 636`, and the slowdown reason is `low_power`. A reactor at
  level 3 generates `round(120 000 * 1.28^2) = 196 608` W, which covers the demand.

These figures are those of the record's date. Since `P5-07` the rig away draws
`active_kw_per_rig` too (section 4), with the working value 6 kW. Rows b and c then draw
`49 000 + 6 000 = 55 000` W, which 120 000 W still cover, so their factors do not change. In row g
the docks draw `round((18 + 6) * 1.11^9 * 1000) = 61 393` W, so `D` is 203 954 W, the power factor
`floor(1000 * 120 000 / 203 954) = 588` and the station factor 588; a reactor at level 3 no longer
covers that demand, and one at level 4, `round(120 000 * 1.28^3) = 251 658` W, does. The API tests
on the repository config (`apps/api/src/game-config-power.test.ts` and
`game-config-heat.test.ts`) check these current figures, with the dissipation retuned by `P4-08`
(see the note after the worked examples), and the domain tests keep the figures of the record with
no draw per rig.

**Example 2: water runs out and comes back, with a split.**

A station with a reactor and life support burns `50 + 30 = 80` millionths of a water unit per
millisecond. At 10:00:00.000 it has 100 water and a remainder of 0, so `F = 100 000 000`.

| Instant      | Event                         | Water | Remainder | Supplied |
| ------------ | ----------------------------- | ----- | --------- | -------- |
| 10:00:00.000 | state                         | 100   | 0         | yes      |
| 10:00:00.001 | the first unit starts to burn | 99    | 999 920   | yes      |
| 10:07:00.123 | a settle (no command)         | 66    | 390 160   | yes      |
| 10:20:50.000 | dry instant                   | 0     | 0         | no       |
| 10:40:00.000 | a rig returns with 90 water   | 90    | 0         | yes      |
| 10:58:45.000 | dry instant                   | 0     | 0         | no       |

- At 10:07:00.123, 420 123 ms have passed: `80 * 420 123 = 33 609 840` millionths are burned, so
  `F = 66 390 160`, which is 66 units and a remainder of 390 160.
- The dry instant from 10:00:00.000 is `ceil(100 000 000 / 80) = 1 250 000` ms later, at
  10:20:50.000. From the settled state of 10:07:00.123 it is `ceil(66 390 160 / 80) = 829 877` ms
  later, which is the same instant. The split changes nothing.
- From 10:20:50.000 to 10:40:00.000 the reactor gives its 80 kW baseline and every cycle that
  starts runs at the floor. No water is burned and no remainder is owed.
- At 10:40:00.000 the cargo arrives in step 2, so the start pass and the factor at that instant
  already see a supplied station. The 90 units last `90 000 000 / 80 = 1 125 000` ms. These numbers
  show the problem that `P4-08` fixes: today one rig trip feeds the station for less than 19
  minutes.

**Example 3: a job blocked by `storage_full` retries when water burns down.**

A station has storage at level 1 (capacity 60 m3, so 60 000 000 cm3), a reactor and life support.
At 12:00:00.000 it holds 40 000 metals (800 cm3 each, 32 000 000 cm3) and 28 010 water (1 000 cm3
each, 28 010 000 cm3), with a water remainder of 0. Its use is 60 010 000 cm3, so it is over
capacity, and the refinery's Metal Plating job is blocked with `storage_full`.

- `W_max = floor((60 000 000 - 32 000 000) / 1 000) = 28 000`.
- `fits_at = 12:00:00.000 + floor((28 010 000 000 - 28 001 000 000) / 80) + 1 = + 112 501` ms, so
  12:01:52.501.
- At that instant `80 * 112 501 = 9 000 080` millionths are burned, so `F = 28 000 999 920`: 28 000
  water and a remainder of 999 920. Use is 60 000 000 cm3, exactly the capacity, which is not over.
  The start pass runs: the refinery takes 10 metals and its cycle starts.
- A settle at 12:01:00.000 finds `F = 28 010 000 000 - 4 800 000 = 28 005 200 000` (28 005 water)
  and the job still blocked. From that state `fits_at` is
  `floor((28 005 200 000 - 28 001 000 000) / 80) + 1 = 52 501` ms later, the same 12:01:52.501.

**Note of 2026-12-16 on the values.** The examples keep the configuration at the date of this
record, which the domain tests copy (`packages/domain/src/test-support/station-rules.ts`). The
constraint pass (`P4-08`) then retuned three groups of values and changed no rule: unit volumes
are ten times larger (water 10 000 cm3, metals 8 000 cm3), the reactor and life support burn
0.005 and 0.003 water per second (8 millionths per millisecond together), and radiators at level 1
dissipate 7.5 heat units per second. On the current config, example 1 runs the refinery at full
speed in rows a to d, example 2 lasts ten times as long, and example 3 holds a tenth of its units.
In row g the radiators at level 10 dissipate `round(7 500 * 1.18^9) = 33 266` mhps, more than the
18 099 produced, so the heat factor is 1000 and the station factor is the power factor: 588 with the
draw per rig of `P5-07` (`D` = 203 954 W).
The API tests that read the real config (`apps/api/src/game-config-*.test.ts`) state those
figures. The generation, the baseline, the floor and the storage capacity are unchanged.
`gameconfig/README.md` records the pacing targets that the new values serve.

**Note of 2026-12-16 on the balancing pass.** Roadmap item `P7-12` retuned the same values once
more and changed no rule, so the figures of the note above are those of the constraint pass and not
of the current config. The reactor and life support now burn 0.002 and 0.001 water per second
(3 millionths per millisecond together), the reactor output grows by 1.1 per level and the radiators
by 1.15 per level, so the radiators at level 10 dissipate `round(7 500 * 1.15^9) = 26 384` mhps. The
pass also decided the config rule of section 10: `launch_power_check` stays true, so a rig launch
needs power. The dry baseline of 80 kW still carries the Mining Docks at level 1 with their rig,
which the config validation checks. The reasons are in `gameconfig/README.md`.

## Consequences

- **One factor, read at one point.** Production keeps the cycle model of ADR-0006 unchanged. The
  factor is computed in one place (`P4-04`) and read only at a cycle start, so power and heat need
  no breakpoints of their own and no running cycle is ever recomputed.
- **Two new breakpoints.** `nextChangeAt` gains the dry instant (`P4-03`) and the fits instant
  (`P4-03`, because it exists only once water burns). `P4-02` ships the capacity check and the
  `storage_full` block without the fits instant, which is correct while nothing burns.
- **The state must know which rigs are away.** The rig dock's state depends on the station's
  mining operations. Until `P5-09` moves mining into `simulateStation`, a rig's launch and return
  are a command and an event handler, and each runs the start pass as ADR-0006 requires. `P4-03`
  must load whether a rig is away into the station state that `simulateStation` reads. Until
  `P5-09`, a settle that runs after a rig's return is due and before its handler has run still sees
  the rig away, so a cycle that starts in between reads the docks as active. This is the limit of
  the mining handlers that do not go through `settleStation` yet (ADR-0003), and it ended with
  `P5-09`, which made the phase ends part of `simulateStation`. The split-invariance
  tests of `P4-03` and `P4-04` therefore hold the rigs fixed inside an interval.
- **A dry station over capacity recovers through its inventory, not through a rig.** The storage
  check refuses a launch whatever the power, and a dry station burns nothing, so no fits instant
  comes. The player gets back within capacity by spending what the station holds: a construction
  or an upgrade (the storage upgrade also raises the capacity), and from Phase 6 a sale at a hub.
  This follows from D7 as it stands.
- **The remainder is in millionths.** `P1-09` adds `consumption_remainder` in millionths of a unit,
  not thousandths. The roadmap item is changed with this record.
- **Config changes in three steps.** `P4-02`, `P4-03` and `P4-04` delete the keys marked in section
  11 and add the `station_constraints` keys they read, each with its checks. `P4-08` tunes the
  values, and the balancing pass of `P7-12` may replace them.
- **Balance problems this record does not fix.** A station without radiators runs its factories at
  the floor (row e), and the starter station of D14 has no radiators. `P4-08` must make a starter
  station run one factory comfortably, by its numbers or by making radiators part of the first
  steps. Water does not last (example 2), and the storage scale holds tens of thousands of units
  (example 3). Both are `P4-08` work.
- **The player sees a factory's own draw slow itself.** A factory's active draw and heat count in
  the factor of its own next cycle. This is the steady state: the factor is what the station can
  carry with everything that runs.
- **Water is a shared input.** Two blueprints take water as an input. A factory that takes the last
  whole units leaves only the remainder as fuel. The station is dry at that instant when the
  remainder is zero, and the factor of every cycle that starts at that instant is then the floor.
  Otherwise it is dry once the remainder is burned, at most 12.5 seconds later at today's rates.
  This is the player's choice, and the slowdown reason names it.
- **The journal summarises an oscillating condition (`P4-07`).** A throttle, an overflow or a dry
  resource that comes and goes with the cycles writes one `warning` when it begins and one `info`
  entry once it has stayed away for 30 minutes, which says how many times it came back. The dry
  instant now writes an entry, so the wake event is due at it (ADR-0003, section 3), and the close
  instant of a record is a change that `nextChangeAt` reports. A station that is already throttled,
  over capacity or dry when the records are introduced (migration `0025`) writes its warning at
  its next instant. The summary is dated at the end of the hold, so a player who comes back within
  the hold of a condition that has cleared sees its warning and not yet its summary.
- **Known gaps.** Power and heat do not slow rigs or constructions, and a deficit does not change
  how much heat a factory makes (no feedback). Both can come later on the same kernel, as D6 notes.

## Alternatives considered

- **Heat that accumulates over time (D6, option b).** Rejected by D6: a temperature that rises and
  falls needs a breakpoint at every threshold and punishes an absent player.
- **Recomputing running cycles when the factor changes.** Rejected for the reason ADR-0006 gives:
  every change of power or heat would move the end of every running cycle.
- **Active and idle draws added together.** The config gives the docks an idle draw of 4 and an
  active draw of 18. Adding them would make the active value mean "extra draw", which no number in
  the config reads as. Replacing is simpler to show: a building draws one value at a time.
- **An active state for every building.** Storage, life support, scanner and radiators would need a
  definition of "active" that no player action gives. A scan is a read, and the other three work
  all the time. Their active keys are deleted instead.
- **A factory's own `active_kw` instead of the blueprint's `base_power_kw`.** Rejected: the
  blueprint value lets a light recipe draw less than a heavy one, which gives the choice of
  blueprint a cost. One number per blueprint, scaled by the factory level, is the single source.
- **Floating-point factors.** Rejected: a factor that is a whole number of thousandths is shown
  exactly, stored if needed, and cannot differ between two settles. Integer figures per building
  (section 3) make the sums exact too.
- **A remainder in thousandths, as `P1-09` first planned.** Rejected in section 6: it loses burns
  smaller than a thousandth and breaks split invariance.
- **A unit leaves the inventory only once fully burned.** The remainder would then be a debt, and
  the reactor would burn water the inventory still shows. Taking the unit when it starts to burn
  keeps the inventory honest and makes `F > 0` the whole test for a supplied station.
- **No retry at the fits instant.** A `storage_full` job would then wait for the next arrival,
  level change or command. Rejected in section 8: the wait could last days, and a stored state could
  hold a blocked job that could start.
- **A hard cap with loss or with waiting rigs (D7, options b and c).** Rejected by D7: a loss breaks
  the no-loss pillar, and a waiting rig needs a queue and a state of its own.
- **Mass as a second capacity.** Rejected: one comparison is the rule of D7, and the player sees one
  gauge.
- **A baseline computed from the essential demand instead of configured.** It would always cover the
  essentials, without a config check. Rejected: D17 asks for a configured baseline, and a fixed
  number is easier to show and to tune. The config check of section 10 gives the same guarantee.
- **No power check on a launch (D34, option b).** Simpler, and power then refuses nothing. It is
  the alternative put to the owner in section 10: the D17 baseline would then have no effect on play
  while life support is built. It is not rejected: since the owner's answer of 2026-12-15 it is the
  value false of `launch_power_check`, and `P7-12` chooses between the two.
