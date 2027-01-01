# Beltwork Game Config

This folder holds the content data of Beltwork: resources, buildings, blueprints, asteroids, the
map, the trading hubs, the delivery contracts, the starting kit of a station, the objectives of the
guided first session, and the prompts of the generated images.

Purpose:

- centralize content definitions;
- make balancing tunable without rewriting logic;
- be the reference for every content value. There is no separate content document (roadmap
  decision D33).

The values are the first iteration that the balancing pass decided (roadmap item `P7-12`, decision
D33): one pass over every file, so that the numbers are designed together. "Balancing pass: the
first iteration" below states the design, the choices the owner left to the pass, and its
recommendations. Each file's section states the intent of its values, and the two tables of pacing
targets name the scenario test that holds each one. A second agent reviewed the iteration against
published game design resources (`P7-13`): "Review of the balancing pass" below lists its sources,
its findings, the one recipe it changed and its questions for the owner. The economy harness
measures the values (`P7-06`), and the final balance pass tuned and froze them (`P8-08`): "Final
balance pass" below states the two values it changed, what the harness measured before and after,
and the findings that no value can fix, as questions for the owner.

## Validation

Every JSON file in this folder has a Zod schema in `packages/game-config` (`@beltwork/game-config`).
The schemas are strict: a key that the schema does not name is an error, so a typo fails
validation instead of being ignored. A JSON file in this folder without a schema is also an error.

```bash
npm run config:validate                 # validates this folder
npm run config:validate -- path/to/dir  # another folder (absolute, or relative to the repository root)
```

The command prints every issue at once, as `file at path: message`, and exits with code 1 on any
issue. The API runs the same validation at boot and refuses to start on an invalid config (it reads
`GAME_CONFIG_DIR`, which defaults to this folder). The schemas are the reference for types and
ranges; this file describes what each part is for.

Validation runs in two steps:

1. Each file against its schema: types, ranges, required fields, unique ids, and per-file rules
   (world bounds not empty, asteroid composition sums to 1, prerequisite format, hub stock and
   price bounds, every resource volume a whole number of cubic centimetres, every
   `consumes_per_sec` rate a whole number of thousandths of a unit, every power and heat value
   zero or more, `station_constraints.efficiency_floor` a whole number of thousandths above 0
   and at most 1, every `level_extra_costs[].from_level` from 2 to its building's `max_level`,
   every `stat_increase_costs[].stat` a stat of its building's own `level_scaling`, the
   contract values of `contracts.json`, and the objectives of `objectives.json`: unique ids, an
   upgrade goal of level 2 or more, and no title or hint that names a contract, a delivery or the
   cycler).
2. Cross-file references, once every schema passes:
   - starting inventory, build costs, extra level costs, stat increase costs, upkeep, blueprint
     inputs and outputs,
     and asteroid compositions name resources from `resources.json`;
   - startup buildings name buildings from `buildings.json`, at a level each can reach, and meet
     the prerequisites of each other at their levels;
   - building prerequisites, to unlock and to upgrade, name another building, at a level it can
     reach, without cycles, and a station can bring every building to its `max_level`;
   - blueprints run in a building from `buildings.json`, at a level it can reach, and that
     building has the `global_rules.speed_scaling_stat` stat;
   - stat names in `asteroids.json` (`rig_slot_stat`, `mining_rate_stat`, `rig_cargo_stat`,
     `scan_range_stat`),
     `blueprints.json`
     (`speed_scaling_stat`, `efficiency_scaling_stat`) and `buildings.json`
     (`station_constraints.storage_capacity_stat`, `power_generation_stat`,
     `heat_dissipation_stat` and `factory_gate_stat`) exist in some building `level_scaling`;
   - each building has at most one power role and the power keys of that role only (ADR-0007,
     section 11): a factory
     (a building that runs a blueprint) has `power_rules.active_kw_scale_per_level` and no
     `active_kw`, the rig dock (a building with `operational_rules.rig`) has both and
     `active_kw_per_rig` (roadmap item `P5-07`), a generator (a
     building that scales `power_generation_stat`) has neither, consumes something and has
     `operational_rules.dry_power_kw`, and any other building has neither and no `dry_power_kw`;
   - each building has the heat keys of its role only: a factory has
     `heat_rules.active_hps_scale_per_level` and no `active_hps`, the rig dock and a generator have
     both, and any other building has neither;
   - a generator's `dry_power_kw` is at most its generation at level 1, so water never lowers the
     output;
   - while `station_constraints.launch_power_check` is true, the `dry_power_kw` of every generator
     is at least the largest essential demand that one rig away can cause (ADR-0007, section 10):
     the idle draw of every building that is not a factory or a rig dock, plus the active draw of
     each rig dock with one rig away (`active_kw + active_kw_per_rig`) at its `max_level` (at
     level 1 when its scale per level is below 1). With the current config that is 79 893 W
     against 80 000 W. While the check is false, the bound is not
     checked;
   - the `max_level` of every factory is at most the largest level that the life support gate
     allows: the stat that `station_constraints.factory_gate_stat` names, at the maximum level of
     life support and rounded down, so every factory level can be reached (10 against 10 today);
   - no resource is named `credits` and no building cost names it: buildings and upgrades cost
     resources and time, never credits (decision D8, ADR-0008). A level costs the resources of
     level 1, those of the extra level costs it has reached and those of the stat increase costs
     of the stats it raises, so the check reads `base_build_cost`, every `level_extra_costs[].cost`
     and every `stat_increase_costs[].cost`;
   - the stat of every `stat_increase_costs` entry rises at some level of its building from 2 to
     `max_level`, so some level pays the cost (roadmap item `P5-07`);
   - exactly one building has `operational_rules.freighter`: the Trade Dock
     ([ADR-0009](../docs/adr/0009-hub-markets.md), section 7);
   - at most one building has `operational_rules.thruster`, the Station Thrusters
     ([ADR-0020](../docs/adr/0020-station-drift.md)), and it scales the `speed_stat` that they name, above 0
     and never falling with the level;
   - the Trade Dock, and no other building, scales the two stats that `hubs.json` names:
     `freighter_slot_stat` in the stepped form with at least one freighter at level 1, and
     `commission_rate_stat` with a rate in `[0, 1)` at every level up to `max_level` that never
     rises with the level. The two keys name different stats;
   - an enabled building scales the stat that `asteroids.json` `scan_rules.scan_range_stat`
     names, and every building that scales it gives a scan range above 0 at level 1 that never
     falls with the level (decision D18), so a station can always scan and an upgrade never
     shrinks its range;
   - while `map.json` `asteroid_spawn_rules.station_scan_guarantee.enabled` is true, the smallest
     scan range at level 1 of those buildings is above `min_station_to_asteroid_distance`, so the
     disk that the guarantee fills around a station leaves room for an asteroid;
   - hub commodities name resources, and every hub lies inside the world bounds of `map.json`;
   - the disks of radius `min_hub_distance` (`map.json`) around the hubs hold at most half of the
     whole-number positions of the world, so placement has room away from the hubs. The check
     bounds the positions in a disk by the area of the disk widened by half a grid cell diagonal
     (about 0.71), and adds the disks up without removing their overlaps;
   - `station_spawn_rules.min_border_distance` (`map.json`) leaves positions for new stations inside
     the world, and the same disks hold at most half of them;
   - the issuing hubs of `contracts.json` are hubs of `hubs.json`, and every template names a
     resource with the tag `advanced_component`;
   - every contract template has a price range that holds a whole number of credits, and its
     `seed_price_credits` lies in it;
   - the smallest budget of every template buys enough units at its highest price for a whole
     demand to lie in the target band;
   - `min_trade_dock_level` is a level the Trade Dock can reach;
   - the Trade Dock freighter is faster than the fastest cycler that the map and the edge margin
     allow, so a freighter always meets the cycler;
   - the goals of `objectives.json` name buildings and blueprints that exist; a building to build
     is not a startup building, which a station never constructs; an upgrade asks for a level its
     building can reach (any building: the highest `max_level`);
   - the objectives can be done in their order: what each goal needs (the prerequisites of a
     building to build, a built building to upgrade and what its new level requires, the factory
     of a blueprint at its unlock level, the rig dock for a rig, the Trade Dock for a sale) is a startup building or the
     building of an earlier objective;
   - no upgrade goal that the Trade Dock can complete (one that names it, or names no building)
     asks for `min_trade_dock_level` of `contracts.json` or more, so the first session never leads
     to a contract (decision D30);
   - icon ids and generated asset ids are unique across all files, and so are asset output paths.

"Used by" below names what reads a field today. "Descriptive" means the field is validated and
typed but no code reads it.

## Files

### `resources.json`: item and resource catalog

- `resources[]`: `id`, `name`, `icon`, `icon_visual_description`, `tags` (`raw`, `component`,
  `advanced_component`), `base_mass_kg`, `base_volume_m3` (the room one unit takes in storage, a
  whole number of cubic centimetres written in m3, such as `0.007` for 7 000 cm3; the constraint
  pass, roadmap item `P4-08`, set them at 7 to 40 litres a unit, and the balancing pass kept them,
  see "Pacing targets of the station constraints" below),
  `base_value_credits` (reference value of one unit, in whole credits, at least 100 so that the
  cheapest unit is worth about 100 credits and the rounding of the price of a trade line, at most
  one credit, is at most one percent of the reference value of one unit; the base prices of
  `hubs.json` are set around it, and so are contract rewards). Used by: journal text (`name`), the catalog route `GET /v1/catalog` (`id`,
  `name`, `icon`, `tags`, which the web client shows), the storage rules of the domain
  (`base_volume_m3`, see "Power, heat, water and storage" below), and the creation of a contract
  week (`base_value_credits`, the reference value that bounds a template's reward, see
  `contracts.json` below), and the net worth leaderboard (`base_value_credits`, the value of a unit
  in the inventory, on a freighter or in a building's construction cost,
  [ADR-0012](../docs/adr/0012-net-worth-leaderboard.md); the stored net worth of every station is
  counted again at the new values by the world bootstrap of the release that changes them). The rest is descriptive: mass is
  not a storage constraint. Volume is the only capacity metric
  ([ADR-0007](../docs/adr/0007-station-constraints.md), section 8), so the file has no
  `inventory_model` block any more.
- `icon_master_prompt`, `icon_output_background`: icon generation (see below).

Intent of the values (`P7-12`). The file keeps its ten resources: four raw resources, the four
components that the refinery makes from them, and the two advanced components of the assembler.
Each has a use that the others lack, so none was removed. The reference values follow one rule,
cost plus time: a raw resource is worth more the scarcer it is in the belt against what the recipes
ask for, and every product is worth its inputs plus the time of its factory, about 10 credits per
second of a refinery cycle and 12 to 14 per second of an assembler cycle.

| Resource           | Value | Why                                                                                                                         |
| ------------------ | ----- | --------------------------------------------------------------------------------------------------------------------------- |
| `water`            | 100   | The floor of the scale. The belt holds more than the upkeep and the coolant recipes use.                                    |
| `carbon_materials` | 150   | 27 percent of an average haul, and only polymer parts and a few buildings use it (200 before).                              |
| `metals`           | 200   | The bulk resource: 43 percent of an average haul and about half of every recipe and cost.                                   |
| `conductors`       | 400   | 11 percent of an average haul against a quarter of what the advanced recipes take (300 before).                             |
| `metal_plates`     | 550   | 10 metals and 120 seconds make 6.                                                                                           |
| `wire_spools`      | 750   | 8 conductors and 110 seconds make 6.                                                                                        |
| `polymer_parts`    | 400   | 10 carbon materials and 124 seconds make 7.                                                                                 |
| `coolant_cells`    | 700   | 14 water, 4 metals and 180 seconds make 6.                                                                                  |
| `rig_kits`         | 7,200 | 4 plates, 6 wire spools, 10 polymer parts and 300 seconds make 2 (8 plates and 4 polymer parts before the review, `P7-13`). |
| `station_parts`    | 9,000 | 10 plates, 6 wire spools, 4 coolant cells and 360 seconds make 2.                                                           |

Before the pass a rig kit (2,400) and a station part (3,000) were worth about half of the
components that went into them, so assembling destroyed value and a contract at its reference
value paid less than selling the inputs. Now every blueprint's outputs are worth 1.3 to 2.2 times
its inputs (`RECIPE_VALUE_RATIO` of `balance.test.ts`). A unit of an advanced component is worth
about 40 times a unit of a raw resource, and a freighter carries units, so one trip of advanced
components carries far more value than one trip of ore: the Trade Dock rewards a station for
processing what it sells.

### `buildings.json`: station building definitions and scaling

- `defaults`: default max level and upgrade multipliers. Descriptive. The multipliers are at
  least 1.
- `station_constraints`: the station-wide constraint rules of
  [ADR-0007](../docs/adr/0007-station-constraints.md). Each `_stat` key names a building
  `level_scaling` stat, so no building id is written in code. `storage_capacity_stat` (`inventory_capacity_m3`)
  names the stat that gives a station its storage capacity, in m3. `power_generation_stat`
  (`power_generation_kw`) names the stat that a generator gives while it is supplied with what it
  consumes, in kW. `launch_power_check` (a boolean; the balancing pass `P7-12` decided true, D34, see
  "Balancing pass: the first iteration") turns on the power check on a mining launch: while it is true, a launch is
  refused with `insufficient_power` when the station generates less than its buildings other than
  the factories draw with the new rig away. `heat_dissipation_stat` (`heat_dissipation_hps`)
  names the stat that removes a station's heat, in heat units per second. `efficiency_floor`
  (0.25, a whole number of thousandths above 0 and at most 1) is the lowest speed
  at which a factory runs, however short of power or hot the station is, and the speed of every
  factory while life support is dry. `factory_gate_stat` (`max_factory_level_gate`) names the stat
  that caps the level of a station's factories: the building that scales it is life support, and
  no factory may be upgraded above that stat at the level of life support, rounded down (1 plus 1
  per level, so a factory may reach the level of life support). Used by the storage, power and
  heat rules of the domain and by the upgrade command.
- `station_tiers[]`: the visual tiers of a station (art plan of December 2026): `tier` (1, 2, 3...
  in list order), `name` and `min_total_levels`, the least sum of the built levels of the station's
  buildings that reaches the tier (0 for the first, then strictly rising). Outpost from 0, Settlement
  from 12, Colony from 30 and Citadel from 55: a new station has 4 levels and a station with every
  building at its maximum has 90, so the tiers come at about a seventh, a third and three fifths of
  the way. The tier is the station's rank. It decides only what the help crates of `help.json` hold, and there is still no station level (decision D5):
  the API sends it as `tier` of the station snapshot and of each station of the map
  (`stationTier` of `@beltwork/domain`), and the client shows one of the tier's images
  (`station_t<tier>_v<n>` of `game_assets.json`) on the map. The panel of the control tower shows the tier's name and the levels to the next one.
- `buildings[]`:
  - identity: `id`, `name`, `icon`, `icon_visual_description`, `icon_level_visuals` (optional:
    looks of the icon at higher levels, each a `from_level` of at least 2 and at most `max_level`,
    by ascending `from_level`, and its own `icon_visual_description`; the generator writes
    `<icon>_lv<from_level>.png`, and the station canvas draws a building with the look of the
    highest `from_level` at or below its level whose image exists, so every other level from 3
    shows a new stage), `description`, `enabled`;
  - construction: `max_level`, `unlock_prereqs` (`buildings_required` as
    `"<building_id>:<level>"`; there is no station level, decision D5), `upgrade_prereqs[]`
    (optional: each entry has a `from_level` of at least 2 and at most `max_level`, and the
    `buildings_required` of that level and every level above it, on top of `unlock_prereqs`; when
    two entries name one building the higher level counts), `base_build_cost`
    (resource id to whole units; never credits), `base_build_time_sec`, `upgrade_curve`
    (`cost_multiplier_per_level` and `time_multiplier_per_level`, each at least 1). Level `n`
    costs `base_build_cost * cost_multiplier_per_level ^ (n - 1)` per resource, rounded up to a
    whole unit, and takes `base_build_time_sec * time_multiplier_per_level ^ (n - 1)`, rounded up
    to a whole second ([ADR-0005](../docs/adr/0005-construction-rules.md)). Optional
    `level_extra_costs[]` (roadmap item `P3-09`) adds resources that higher levels need: each
    entry has `from_level` (a whole number from 2 to the building's `max_level`), `cost`
    (resource id to whole units, at least one resource, never credits) and
    `cost_multiplier_per_level` (at least 1). Level `n`, from `from_level` on, adds
    `cost * cost_multiplier_per_level ^ (n - from_level)` per resource, rounded up to a whole
    unit, to the cost of the curve; a resource that both name is summed, and the time is
    unchanged. Today every building needs 4 `station_parts` at level 5 (storage at level 6),
    growing by 1.6 per level (4, 7, 11, 17, 27 and 42 from level 5 to level 10), so a growing
    station needs the assembler's advanced product or the hubs. An API test
    (`apps/api/src/game-config-construction.test.ts`) checks on this config that a station can
    make every resource of an extra cost, and the inputs of its blueprint in turn, before any
    building level it needs on the way asks for it: the assembler makes `station_parts` from
    level 2, which needs life support and the refinery at level 2 only, and the refinery makes
    the inputs by level 2. Optional `stat_increase_costs[]` (roadmap item `P5-07`) adds resources
    that only the levels at which a stat rises need: each entry has `stat` (a stat of the
    building's own `level_scaling` that rises at some level up to `max_level`), `cost` (resource
    id to whole units, at least one resource, never credits) and `cost_multiplier_per_increase`
    (at least 1). The `k`-th level from 2 on at which the stat is larger than at the level below
    adds `cost * cost_multiplier_per_increase ^ (k - 1)` per resource, rounded up to a whole unit;
    every other level adds nothing for it, so a level may cost less of that resource than the
    level below. Today the mining docks pay 8 `rig_kits` at level 3, the first level that adds a
    rig slot (`max_active_rigs`), and twice as many for each further slot, so 16 at
    level 7; the assembler makes `rig_kits` from level 1. The same API test covers
    them. The domain computes
    these values (`packages/domain/src/construction/`). The build route takes the cost and the time
    of level 1 and the upgrade route those of the next level; both check the prerequisites, and
    the upgrade route also `max_level` and, for a factory, the life support gate. The station snapshot shows them for every building the
    station can build and for the next level of every building it has;
  - power: `power_rules`, with `idle_kw` (the draw of the building while it is idle, zero or more)
    on every building, `active_kw_scale_per_level` on the factories and the rig dock, and
    `active_kw` and `active_kw_per_rig` (the draw that each rig away adds, roadmap item `P5-07`)
    on the rig dock only. Used by the power rules of the domain, as "Power, heat,
    water and storage" below lists;
  - heat: `heat_rules`, with `idle_hps` (the heat of the building while it is idle, zero or more)
    on every building, `active_hps_scale_per_level` on the factories, the rig dock, the
    generator and the thrusters, and `active_hps` on the last three only. Used by the heat rules of
    the domain, as "Power, heat, water and storage" below lists;
  - `operational_rules`: optional `consumes_per_sec` (resources a built building burns per second,
    each a whole number of thousandths, used by the water burn of the domain), `dry_power_kw` (the
    generation of a generator while it has nothing to burn, the D17 baseline, used by the power
    rules), `rig` (the flight and mining speeds of a mining rig, used by mining; its
    cargo is a stat of the docks, above), `thruster` (what moves the station: the `speed_stat` in map
    units per hour, `consumes_per_unit`, the resources burned per map unit, and `max_course_days`, the longest
    course) and `freighter` (the Trade Dock's
    freighter: `cargo_units`, a whole number of at least 1 that each leg of a trip carries at
    most, and `move_speed_units_per_min`, above zero; exactly one building has it, roadmap
    `P6-07`);
  - `level_scaling[]`: one stat per entry, `stat`, `base`, optional `semantics`, and one growth
    form: `per_level_multiplier`, `per_level_add` (zero or more when with `per_level_add_growth`, above
    zero: what each level adds more than the level below it added), or `per_level_add_every_n_levels` with
    `add_value`. The stepped form counts discrete things, so its `base` is a whole number of zero
    or more and its `add_value` a whole number of one or more. Its optional `first_add_level` (2 or
    more) is the first level that adds `add_value`; without it that level is
    `per_level_add_every_n_levels` + 1. Used by: mining rig slots (the
    stat named by `asteroids.json` `mining_rules.rig_slot_stat`, which must use the stepped form)
    and the mining rate of the docks (the stat named by `mining_rules.mining_rate_stat`,
    `mining_rate_multiplier`, in any form), the cargo of each rig (the stat named by
    `mining_rules.rig_cargo_stat`, `rig_cargo_units`, in any form, rounded down to a whole unit and at
    least 1 at every level), and the scan range (the stat named by
    `asteroids.json` `scan_rules.scan_range_stat`, `scan_range_units` of the Scanner and Survey,
    in map units).
    Also used by the factory rules of the domain: the stats named by `blueprints.json`
    `global_rules.speed_scaling_stat` (`production_speed_multiplier`, refinery and assembler) and
    `global_rules.efficiency_scaling_stat` (`blueprint_efficiency_multiplier`, refinery), as
    [ADR-0006](../docs/adr/0006-factory-jobs.md) specifies: speed shortens a cycle, and efficiency
    raises its output. And by the storage rules of the domain: the stat named by
    `station_constraints.storage_capacity_stat` (`inventory_capacity_m3`, storage) gives the
    storage capacity. And by the upgrade command: the stat named by
    `station_constraints.factory_gate_stat` (`max_factory_level_gate`, life support) caps the
    level of the factories. And by the Trade Dock rules of the domain
    (`packages/domain/src/hub/trade-dock.ts`): the stats named by `hubs.json`
    `freighter_slot_stat` (`max_active_freighters`, the freighters a station can have in flight at
    once, stepped form) and `commission_rate_stat` (`commission_rate`, the commission rate on sales
    at a level, before the floor `min_commission_rate`).
- Used by: journal text (`name`), mining (the `mining_docks` rig and rig slots), the catalog route
  `GET /v1/catalog` (`id`, `name`, `icon`, `description`, `max_level`, `enabled`, which the web
  client shows), and the build route and station snapshot (`enabled`: only an enabled building
  can be built or is listed as buildable, with its `name` and construction values).
- `icon_master_prompt`, `icon_output_background`: icon generation.

Intent of the values (`P7-12`). The file keeps its nine buildings: each one is a decision of its
own (what to build or upgrade next), and the pass gives every level of each a reason.

- **Costs.** Level 1 of a building costs 55 to 165 units of raw resources, about one load of the
  first rig (150 units) at most, so the first session is paced by the rig and the queue and not by a
  price. A level
  costs 1.5 to 1.62 times the level before, as before the pass, so level 10 costs 38 to 77 times
  level 1: from 4 loads of 600 units for the radiators to 21 for the assembler. The whole station costs about 171,000 units of raw resources, 971
  station parts and 24 rig kits (120 before 2027-01-01). Costs never include credits (D8).
- **Radiators** cost 15 carbon materials and 40 water at level 1 (55 metals and 40 water before),
  so the starting kit pays for life support and the radiators before the first rig is home, and
  carbon, the resource the belt held too much of when the pass ran (the review, `P7-13`, gave it
  a larger use in rig kits), has one more use.
- **The refinery requires radiators** (`radiators:1`, with `life_support:1`). The pre-built core
  (D14) has no radiators and a factory without them runs at the efficiency floor, so before the
  pass a new player could build a refinery that ran at a quarter of its speed. The prerequisite
  makes the order of the first session the only possible one, and D14 is unchanged.
- **Times.** Level 1 takes 110 to 260 seconds. Every level takes 1.7 times the level before (1.34
  to 1.46 before the pass), so levels 2 and 3 are built within a session (3 to 13 minutes), level
  5 takes 15 to 36 minutes, and the highest level takes between 1.3 hours (the scanner, whose
  highest level is 8) and 11.4 hours (storage at level 12): at most one night. The queue runs one
  job at a time (D4), and the whole station keeps it busy for about 133 hours, so a station takes
  several weeks of short sessions to finish, where the 34 hours of before the pass allowed a few
  days.
- **Station parts** (`level_extra_costs`): 4 from level 5 (level 6 for storage), growing by 1.6 per
  level, 108 for one building and 971 for a whole station (2 growing by 1.5, 44 and 392, before).
  The upper levels are where a station spends what its assembler makes, so that keeping, selling
  and delivering compete for the same goods (GDD, section 7.5).
- **Rig kits** (`stat_increase_costs` of the mining docks): 8 for the second rig slot and twice as
  many for each further one, 120 in all (4 growing by 1.5, 33 in all, before). With the three rigs of
  2027-01-01 it is 8 and 16, 24 in all. A rig slot is the
  largest step of a station's income, so it has the price that shows it.
- **Reactor.** 120 kW at level 1, growing by 1.1 per level to 283 kW at level 10 (1.28 and 1,107
  kW before). Before the pass the reactor at level 5 carried a whole station at level 10, so five
  of its levels were dead. Now the busiest station at the highest levels draws 238 kW (268 with the
  five rigs of before 2027-01-01): the reactor carries it at level 10 and slows it to 98 percent at
  level 8 (87 before). The baseline without water stays
  at 80 kW, above the 79,893 W bound of the launch check.
- **Radiators.** 7.5 heat units per second at level 1, growing by 1.15 per level to 26.4 at level
  10 (1.18 and 33.3 before). One factory runs at full speed at level 1, a second factory needs
  level 3, and the busiest station at the highest levels (22.2 heat units per second) needs level
  9 and is slowed to 90 percent at level 8.
- **Water burn.** 0.002 water per second in the reactor and 0.001 in life support, 10.8 an hour
  (0.005 and 0.003, 28.8 an hour, before): the water left by the first session, and later one load of
  grown docks at the common asteroid, lasts a night (see
  "Pacing targets of the station constraints").
- **Rig cargo** (`rig_cargo_units` of the mining docks, owner decision of 2026-12-22): 150 units at
  level 1 and 100 more per level, so 650 at level 6 and 1,050 at level 10. Before, a rig carried 600
  units at every level. The first trips are small and fast, and every level of the docks makes each
  rig carry more (see "Owner decisions of 2026-12-22").
- **Storage** (owner decision of 2026-12-29): 10 m3 at level 1 and steps of 6, 12, 18 m3 and so on, to
  406 m3 at level 12 (60 m3 plus 40 per level before, see "Owner decision of 2026-12-29: smaller storage").
- **Mining docks, scanner, life support.** Otherwise unchanged by the pass: one rig, a second at
  level 3 and a third at level 7 (one more every two levels before 2027-01-01, see "Owner decision of
  2027-01-01: at most three ships of each kind"), a mining rate that grows by 1.09 per level, 6 kW per rig away, a scan range of 1,200 units plus 300 per level, and a factory gate of the
  level of life support.
- **Trade Dock.** One freighter of 500 units, a second at level 5 and a third at level 9 (one more
  every two levels before 2027-01-01). The
  commission is 7.5 percent at level 1 and falls by half a point per level to 3 percent at level
  10 (6 percent falling to 2.4 before), which is the floor `min_commission_rate` of `hubs.json`.

### `blueprints.json`: production graph

- `blueprints[]`: `id`, `name`, `icon`, `icon_visual_description`, `description`, `building_id`,
  `inputs[]` and `outputs[]` (`resource_id`, whole `amount`), `base_duration_sec`,
  `base_power_kw`, `base_heat_hps`, `unlock_prereqs.building_level_min`. A blueprint has no mode:
  the player chooses continuous or batch when starting a job. Used by: the factory rules of the
  domain (`building_id`, `inputs`, `outputs`, `base_duration_sec`, read by
  `stationRulesFromCatalog`), which every settle of a station runs, the production routes,
  which check `unlock_prereqs.building_level_min` and that the blueprint runs in the building
  (`PUT /v1/station/buildings/:buildingId/production`), and the
  catalog route `GET /v1/catalog`, which serves `id`, `name`,
  `icon`, `description`, `building_id`, `inputs`, `outputs`, `base_duration_sec` and
  `unlock_prereqs.building_level_min` (as `min_building_level`) to the web client. The rest is
  descriptive. `base_power_kw` and `base_heat_hps` are the single source of a factory's active
  draw and heat (see "Power, heat, water and storage" below).
- `global_rules`: `speed_scaling_stat` (the building stat that shortens a cycle; every building
  that runs a blueprint scales it), `efficiency_scaling_stat` (the building stat that raises the
  output of a cycle; a building that does not scale it has an efficiency of 1), both used by the
  factory rules of the domain, `max_batch_cycles` (the largest number of cycles a player may order
  for one batch job, a whole number from 1 to 2 147 483 647, the range of the `factory_jobs`
  integer columns; used by the production start, which answers `400 invalid_batch_count` above
  it), and `duration_formula`, the cycle duration formula as text (descriptive).
- The production rules are in [ADR-0006](../docs/adr/0006-factory-jobs.md): a cycle takes its
  inputs at its start, adds its outputs at its end, and lasts
  `ceil(base_duration_sec * 1000 * 1000 / (speed * station_permille))` milliseconds, where
  `station_permille` is the station efficiency factor of ADR-0007, section 7, in thousandths at the
  cycle's start (see "Power, heat, water and storage" below). Its output is `amount * round(1000 * efficiency)`
  thousandths of a unit per output line, and the job keeps the fraction below a whole unit.
- `icon_master_prompt`, `icon_output_background`: icon generation.

Intent of the values (`P7-12`). The pass left the quantities of the six recipes of the two chains
unchanged: one refinery blueprint per component and one assembler blueprint per advanced
component, both of which need plates and wire and one component of their own (polymer parts for
rig kits, coolant cells for station parts). The review (`P7-13`) then changed one recipe: Rig Kit
Assembly takes 4 plates, 6 wire spools and 10 polymer parts instead of 8, 6 and 4, so that carbon
materials have a use ("Review of the balancing pass", finding R1).

- **Cycle times are twice those of before the pass**: 110 to 180 seconds in the refinery, 300 and
  360 seconds in the assembler. A refinery at level 1 used a rig load in 51 minutes, while a
  player who sends a rig twice in each of three sessions a day mines one load every four hours,
  so the factories stood idle and their levels bought nothing. Now one load of the common asteroid
  keeps it working for 1.7 hours (`REFINERY_HOURS_PER_RIG_LOAD`, 1.8 hours for the 650 units of docks
  at level 6), the two loads of a session for 3.4 hours, and storage at level 1 holds the inputs of about 3 hours. The factories still outrun one
  rig, on purpose: buying inputs at a hub is worth it for a station that has factory time to
  spare.
- **Every cycle at the efficiency floor stays shorter than the condition hold.** The journal
  groups the waits of a factory that a slower one feeds in one condition record because each wait
  falls within the 30-minute hold (`STATION_CONDITION_HOLD_MS`, roadmap item `P4-07`, ADR-0007,
  section 9). The longest cycle at the floor, Station Part Assembly at its lowest level, lasts
  1,309,091 ms, about 22 minutes, after the doubling (about 11 before it), so the bound holds.
  `apps/api/src/game-config-factory.test.ts` checks it on this config, so a later pass that slows
  a cycle past it fails there.
- **The refinery is the slower step.** At level 1, one cycle of rig kits takes the components of
  367 seconds of refinery cycles and one cycle of station parts those of 430 seconds, against 300
  and 360 seconds of assembly. A station therefore gains from a refinery ahead of its
  assembler, from the refinery's output bonus, and from components bought at a hub.
- **Emergency Coolant Pack** now turns 3 polymer parts and 8 water into 6 coolant cells in 160
  seconds (6 polymer parts and 10 water into 5 cells in 95 seconds before). Before the pass it was
  worse than Coolant Cell Filling on every count and its description promised an effect on
  overheating that no rule has. Now it is the second way to coolant cells: it takes assembler time
  and carbon where Coolant Cell Filling takes refinery time, metals and more water, so which one
  to run depends on which factory a station has to spare. If the harness (`P7-06`) shows that
  nobody would run it, it is the first candidate for removal (`P7-13`).
- Power and heat per blueprint are unchanged: they hold the targets of the station constraints.

### `asteroids.json`: asteroid templates and mining balancing inputs

- `mining_rules`: the three docks stats that mining reads by name, all used by mining and all
  required on the `mining_docks` building (the API refuses to start otherwise): `rig_slot_stat`
  (the rigs a station can have out at once), `mining_rate_stat` (the multiplier of the rig's
  mining speed at the docks' level, which must be finite and above 0 at every level of the docks)
  and `rig_cargo_stat` (the units one rig carries home at most at the docks' level, rounded down,
  which must be at least 1 at every level of the docks).
- `asteroid_templates[]`: `id`, `name`, `icon`, `icon_visual_description`, `icon_variants`
  (optional: how many looks the template has, `<icon>_v1.png` to `<icon>_v<n>.png`, generated from
  the same description with different seeds; the map picks one per asteroid from a hash of its id,
  so an asteroid keeps its look, and uses `<icon>.png` while none exists; 16 for the common
  chondrite, 8 for the carbonaceous and metal-rich bodies, 4 for the conductor-veined and icy
  ones), `spawn_weight` and
  `depletion_units` (used by the belt top-up, `asteroid_spawn_rules` of `map.json`), `yield_multiplier`
  (multiplies the mining rate of a rig at an asteroid of the template, and is shown on scanned
  asteroids), `composition` (resource id to fraction, sums to 1, used to split a haul into
  resources).
- The mining rate (roadmap item `P5-02`): a rig launched at an asteroid mines
  `mining_speed_units_per_min` (the docks' `operational_rules.rig`) times the docks'
  `mining_rate_stat` at their level, rounded to the millionth, times the template's
  `yield_multiplier` units per minute, rounded to the millionth again. The launch fixes the rate and the rig's cargo on the operation, so an upgrade of the docks
  changes the next launch and not a rig that is out. The rate sets how long the rig mines its haul,
  not the haul, which is `min(cargo at the docks' level, units left on the asteroid)`
  ([ADR-0010](../docs/adr/0010-mining-reservation.md)). With the values of this file and of
  `buildings.json`, docks at level 1 mine their 150 units in 2 minutes 30 seconds at a common
  chondrite, and docks at level 10 their 1,050 units in 6 minutes 12 seconds at an icy rare body
  (169.407676 units per minute).
- `scan_rules`: `scan_range_stat`, the building stat that gives a station its scan range in map
  units (`scan_range_units`, scaled by the Scanner and Survey). Used by the scan
  (`POST /v1/asteroids/:id/scan`) and the map (`scan_area`, `in_scan_range`) through the scanner
  rules of the domain (`packages/domain/src/scanner/range.ts`, decision D18): a station scans the
  asteroids within that stat of its built scanner, at the scanner's level, measured from the
  station, edge included, and a rig can be sent only to an asteroid its player has scanned. With
  the values of `buildings.json` the range is 1200 map units at level 1 and grows by 300 per
  level, to 3300 at level 8. With the 200 asteroids of `map.json` spread evenly over the world, a
  station away from the edge of the world has about 9 asteroids within 1200 units on average
  (200 times the share of the world's area that the disk covers, less the 250 units around the
  station where no asteroid spawns), and the station scan guarantee (`map.json`
  `asteroid_spawn_rules.station_scan_guarantee`) places at least five there when the station is
  created and keeps at least one there afterwards.
- `icon_master_prompt`, `icon_output_background`: icon generation.

Intent of the values (`P7-12`). The five templates stay, with their weights, compositions and
yields: each has one resource it is the best source of, so which asteroid to mine is a decision
that depends on what the station lacks. The table shows a load of 600 units; the first rig carries a
quarter of it, and docks at level 6 carry 650.

| Template           | Weight | Best source of        | A load of 600 units brings                                |
| ------------------ | ------ | --------------------- | --------------------------------------------------------- |
| `common_chondrite` | 40     | nothing, a bit of all | 330 metals, 150 carbon materials, 90 water, 30 conductors |
| `carbonaceous`     | 25     | carbon materials      | 330 carbon materials, 180 water, 60 metals, 30 conductors |
| `metal_rich`       | 20     | metals                | 420 metals, 90 conductors, 60 carbon materials, 30 water  |
| `conductor_veined` | 10     | conductors            | 270 conductors, 210 metals, 60 carbon materials, 60 water |
| `icy_rare`         | 5      | water                 | 390 water, 90 conductors, 60 metals, 60 carbon materials  |

An average haul holds 43 percent metals, 27 percent carbon materials, 19 percent water and 11
percent conductors, while the advanced recipes take about a quarter of their raw inputs in
conductors. Conductors are therefore the resource a station looks for: the common asteroid gives
8 in a load of the first rig and 33 in one of docks at level 6, and the first buildings and upgrades
ask for 10 to 54 each. A new player meets that
limit in the first hours and has three answers: a better asteroid within the scan range (three in
ten asteroids are `metal_rich` or `conductor_veined`, and a station away from the map's edge has
about nine in range), a larger scan range, or the Tranquility Relay, which sells conductors.

`depletion_units` are 500 to 1,050 units (owner decision of 2026-12-28; 8,000 to 12,000 before), so
that one rig of docks at level 10, which carries 1,050, empties any asteroid in one trip. Docks at
level 1 need 4 to 7 trips. The richer the template, the more it holds: 500 `carbonaceous`, 570
`conductor_veined`, 640 `common_chondrite`, 845 `metal_rich` and 1,050 `icy_rare`, 660 on average.
The section "Owner decision of 2026-12-28" below has the measured effects.
`yield_multiplier`
shortens the mining of a load (2.5 minutes at a yield of 1 from docks at level 1), not the haul,
and stays at 0.95 to 1.3.

Asteroid config defines templates only. Runtime asteroid instances carry positions and depletion
state in the database.

### `map.json`: shared world map

- `coordinate_system`: `cartesian_2d`.
- `world_bounds`: `min_x`, `max_x`, `min_y`, `max_y` (integers, min below max). Used by: map
  snapshot, station and asteroid placement.
- `spawn_constraints`: minimum station to asteroid distance, asteroid separation, and
  `min_hub_distance`, the smallest distance between a hub of `hubs.json` and any new station or
  asteroid, so that nothing is placed on top of a hub and no station starts next to one. Used by:
  placement. A new station that cannot meet every distance after its attempts falls back to a
  position that still keeps `min_hub_distance` and `min_border_distance` (below) and ignores the
  others. The cross-file check of the
  hub disks (step 2 of the validation above) keeps at least half of the world's positions open to placement, so
  the fallback practically always finds a position. Two hubs may lie close together: a pair of close
  hubs leaves more room, not less, and their spacing is a balancing value. The distance applies to
  new positions only: stations and asteroids placed before it was added keep theirs until the
  development database is reset (`npm run db:reset`). The balancing pass (`P7-12`) kept 500: a
  freighter crosses it in 100 seconds, so no station has a trip to a hub that is close to free.
- `station_spawn_rules`: `mode` (`random`), `avoid_overlap_radius`, and `min_border_distance`, the
  smallest distance between a new station and every side of the world, a whole number of map units.
  Used by: station placement, which never drops the border distance. With 1000, less than the first
  scan range of 1200, at most 8 percent of a new station's scan range lies outside the world (at a
  corner of the area it leaves, against 75 percent in a corner of the world), and new stations
  start on 64 percent of the map. The owner asked for it on 2026-12-22 (questions Q2 and Q9 below).
  It applies to a placement only: an existing station near a border stays where it is, unless it
  is hidden for inactivity and comes back (below).
- `inactive_stations.hide_after_days`: the days without a connection of its player after which a
  station is hidden, a whole number above 0. A hidden station is not on the map, new stations and
  asteroids may take its place, it is not covered by the station scan guarantee, and the
  worker stops settling it: the absence is simulated in one go on return. When the player
  connects again, it stands at the valid position closest to its old one, under the rules of a new
  station. With 30, a station is hidden after a month, as the owner asked on 2026-12-22. Used by:
  the map, station and asteroid placement, the station wake event and the authentication step.
- `asteroid_spawn_rules` (roadmap item `P5-04`): the belt replenishment. A top-up brings the
  asteroids that are not depleted up to `target_non_depleted_asteroids`, placing new ones with
  full deposits at the spawn distances above. The world bootstrap runs one, and during play the
  world-scoped event `world.asteroid_belt.top_up.v1` runs one whenever a mining launch takes the
  last units of an asteroid and every `top_up_interval_sec`. Depleted asteroids stay in the
  database and keep new ones at a distance.
  - `template_selection` (`weighted_random`): each new asteroid draws its template with a
    probability proportional to the template's `spawn_weight` (`asteroids.json`).
  - `target_non_depleted_asteroids`: the number of asteroids that are not depleted that a top-up
    restores.
  - `seed`: with the top-up's instant (`<seed>:<milliseconds since the epoch>`), it seeds the
    random source of the top-up (`seededRandom01` of `packages/domain`), so the same instant on the
    same map places the same asteroids.
  - `top_up_interval_sec`: time between two scheduled top-ups, a whole number of seconds above 0.
    The scheduled top-up refills what the launch-triggered ones did not, such as the target after
    a config change, so one hour (3600) is often enough.
  - `drift_speed_units_per_hour` (`min`, `max`): each new asteroid drifts in a random direction, at a
    speed drawn between these two, for as long as it exists. One that leaves the map comes back in on
    the opposite side. At 20 to 60 an asteroid crosses the level 1 scan range in 2 to 5 days, and
    moves at most 30 units, 6 seconds of flight, during a trip of half an hour. `0` for both leaves
    the new asteroids where they appear. An asteroid keeps its drift when the config changes.
  - `station_scan_guarantee` (`enabled`, `min_asteroids`, `min_asteroids_at_creation`): while `enabled` is true, every top-up
    first places asteroids so that each station has at least `min_asteroids` asteroids that are
    not depleted within the level 1 scan range of the scanner (the smallest `scan_range_stat` at
    level 1 of the buildings that scale it, `asteroids.json`), and the creation of a station
    triggers a top-up, which gives that station at least `min_asteroids_at_creation` of them, never
    fewer than `min_asteroids`. Those asteroids count towards the target, and the guarantee can leave the
    belt above it. A station whose range has no room left is logged and stays short. The larger number applies once:
    later top-ups, and the return of a hidden station, only give `min_asteroids`. It is on
    since the owner's answer to question Q2 on 2026-12-22, with five asteroids at the creation and
    one afterwards since the owner's decision of 2026-12-30.

Intent of the values (`P7-12`). The map is unchanged: a square of 10,000 units, 200 asteroids that
are not depleted, and the spawn distances. A rig flies 300 units a minute, so the nearest common
asteroid (559 units away on average) is a round trip of 3.7 minutes around 10 minutes of mining,
and a freighter crosses the map's side in 33 minutes. The two hubs of `hubs.json` lie near
opposite corners, so every station has one hub nearer than the other and a reason to care which
one trades what.

### `hubs.json`: NPC trading hubs

The hubs are fixed NPC trading posts on the map, run by Mars or the Moon. A player trades with
them by sending a freighter ([ADR-0009](../docs/adr/0009-hub-markets.md), roadmap section 12, "Hub
market design"). The file is validated and typed (the catalog indexes the hubs by id). Placement
reads the hub positions, to keep new stations and asteroids `min_hub_distance` (`map.json`) away
from them. The world bootstrap creates the hubs from it, with their stocks at `target_stock`, and
stores the parameters of each commodity (`apps/api`, roadmap `P6-12`); `GET /v1/hubs` prices the
stored stocks with them. The trade quote and the trip commit (`POST /v1/hubs/:hubId/quotes`,
`POST /v1/trade/trips`, roadmap `P6-05`) read the hubs, their positions,
`min_commission_rate` from it, and price with the stored parameters.

- `defaults`: `elasticity` and `spread`, used by every commodity that does not give its own.
- `min_commission_rate`: the floor under the commission on sales, a fraction in `[0, 1)`. The
  commission rate of a sale is the larger of the Trade Dock level's rate and this floor
  (`saleCommissionRate` in `packages/domain`), so 0 sets no floor. The owner made it a config
  value on 2026-12-15 and the balancing pass (`P7-12`) set it to 0.03, three percent (ADR-0009,
  section 7; the reason is under "Balancing pass: the first iteration"). Added by `P6-07`.
- `default_price_tolerance_permille`: the price tolerance, in thousandths, that the web client
  applies by default to the estimate of each trade line to set its `limit_total_credits`, a whole
  number in `[0, 1000)`. A sale accepts proceeds down to the estimate times `1 - tolerance`, a
  purchase a cost up to the estimate times `1 + tolerance`. Its value is 10 (one percent), above
  zero so that a small trade by another player between the estimate and the commit does not ask
  the player to confirm a new price (roadmap section 12, point 3). The player can change it in the
  settings of the market page; the API applies no tolerance of its own and serves the default in
  `GET /v1/catalog`. Added by `P7-04`.
- No cap limits one trade line or what one player buys beyond the stock limits and the
  freighter's cargo ([ADR-0013](../docs/adr/0013-market-abuse-guards.md)). The `market_guards`
  block that `P7-07` added (`max_trade_ratio`, `max_player_buy_ratio`, `buy_window_hours`) was
  removed on 2026-12-17, and the schema refuses it as an unknown key. How far one player moves a
  market follows from `target_stock`, `elasticity`, the freighter's cargo and speed and the number
  of freighters, which the target `MAX_PRICE_MOVE_PER_FREIGHTER` of the balance scenarios ties
  together.

- `freighter_slot_stat` (`max_active_freighters`) and `commission_rate_stat` (`commission_rate`):
  the Trade Dock stats of `buildings.json` that give the number of freighters at a level and the
  commission rate at a level, the way `asteroids.json` names `rig_slot_stat`. Used by the Trade
  Dock rules of the domain.
- `hubs[]`: `id` (unique), `name`, `operator` (`mars` or `moon`), `x` and `y` (whole world units,
  inside the world bounds of `map.json`, edges included), and `commodities[]`. A hub trades only
  the resources it lists, each at most once. One resource may be listed by several hubs, each with
  its own values, so it has a different price at each hub.
- `commodities[]`:
  - `resource_id`: a resource of `resources.json`.
  - `target_stock` (S0): whole, at least 1. The stock at which the spot price is `base_price`. The
    world bootstrap seeds the stock at this value when it creates the commodity. The stock itself
    is runtime state, not config.
  - `max_stock` (S_max): whole and greater than `target_stock`. The hub buys nothing that would
    take its stock above it. The pricing in the domain accepts any `max_stock` of at least 1, so
    this schema is the only place that requires `max_stock > target_stock`.
  - `base_price` (P0): whole credits per unit, at least 1.
  - `elasticity` (k, optional): above zero. How fast the price moves with the stock.
  - `spread` (optional): at least 0 and below 2. The gap between ask and bid as a fraction of the
    spot price.
  - `hub_buys` (optional, default true): whether the hub buys the commodity. False makes it a good
    that the hub sells and never buys (ADR-0009, section 1, amendment of 2026-12-15): the largest
    quantity the hub can still buy is zero, and a sale line of it is refused with
    `commodity_not_traded`. Purchases and prices are unchanged. A resource that no recipe makes and
    no asteroid holds, listed only with `hub_buys` false, is a good that only hubs sell, and its
    stock only falls from its seed. The balancing pass (`P7-12`) decided that no such
    good exists in the first iteration, so every commodity is bought (the reason is under
    "Balancing pass: the first iteration").

The spot price is `P0 * exp(k * (1 - S / S0))`, so the price rises as the stock falls and falls as
it rises, and a trade is priced over the stock change it causes (ADR-0009, section 2). The schema
also requires that buying a commodity's whole `max_stock`, `(1 + spread / 2) * value(0, max_stock)`
with `value(0, b) = (P0 * S0 / k) * (exp(k) - exp(k * (1 - b / S0)))`, costs less than `1e10`
credits. The domain evaluates prices in double precision, and below that size the error of a
total stays near a thousandth of a credit. With the stock between zero and `max_stock`, no trade
line can reach a larger total. The config package may not import the domain, so it evaluates this
bound with its own copy of the closed form, and `apps/api/src/game-config-hubs.test.ts` checks that
the copy agrees with the domain and that the domain prices every commodity the schema accepts.

Changing the file for a live world: the next run of the world bootstrap adds a new hub or a new
commodity, with its stock at `target_stock`. A changed value of an existing commodity
(`target_stock`, `max_stock`, `base_price`, `elasticity`, `spread` or `hub_buys`, defaults applied)
is stored with a `retune` row in the hub's price history, and the stock stays as it is: it is a
number of goods, never reset or cut (ADR-0009, section 4). A `max_stock` below the stock makes the
hub buy none of that commodity until purchases bring the stock below it. A hub or a commodity
removed from the file keeps its stock in the database and is no longer traded; it gets the stock
back if it is added again. A world that should start from the new values is reset with
`npm run db:reset`.

Intent of the values (`P7-12`). Two hubs with different lists, near opposite corners of the map.
The Ares Freight Depot (Mars) trades water, metals, metal plates, wire spools, coolant cells and
both advanced components, and pays above the reference value for water, which is scarce on Mars,
for coolant cells and for the advanced components. The Tranquility Relay (the Moon) trades water
below the reference value, with a deeper stock and a lower elasticity, and carbon materials,
conductors, polymer parts, coolant cells and rig kits a little below theirs. So metals and plates
sell at Mars only, carbon, conductors and polymer parts at the Moon only, and station parts are
bought and sold at Mars only.

| Hub                 | Commodity          | `base_price` | Times the reference value | `target_stock` | `max_stock` |
| ------------------- | ------------------ | ------------ | ------------------------- | -------------- | ----------- |
| `ares_depot`        | `water`            | 140          | 1.40                      | 20,000         | 50,000      |
| `ares_depot`        | `metals`           | 190          | 0.95                      | 20,000         | 50,000      |
| `ares_depot`        | `metal_plates`     | 570          | 1.04                      | 5,000          | 12,000      |
| `ares_depot`        | `wire_spools`      | 780          | 1.04                      | 5,000          | 12,000      |
| `ares_depot`        | `coolant_cells`    | 800          | 1.14                      | 3,000          | 8,000       |
| `ares_depot`        | `rig_kits`         | 7,900        | 1.10                      | 3,000          | 9,000       |
| `ares_depot`        | `station_parts`    | 9,900        | 1.10                      | 3,000          | 9,000       |
| `tranquility_relay` | `water`            | 80           | 0.80                      | 40,000         | 100,000     |
| `tranquility_relay` | `carbon_materials` | 150          | 1.00                      | 20,000         | 50,000      |
| `tranquility_relay` | `conductors`       | 390          | 0.98                      | 15,000         | 40,000      |
| `tranquility_relay` | `polymer_parts`    | 390          | 0.98                      | 5,000          | 12,000      |
| `tranquility_relay` | `coolant_cells`    | 680          | 0.97                      | 3,000          | 8,000       |
| `tranquility_relay` | `rig_kits`         | 6,700        | 0.93                      | 3,000          | 9,000       |

- **Base prices** follow the new reference values of `resources.json`, each between 0.8 and 1.4
  times its resource's (`HUB_BASE_PRICE_RATIO`).
- **Stocks of the advanced components** are six times those of before the pass (500 and 1,500).
  A freighter carries 500 units, so one trip bought a hub's whole stock of rig kits or sold it
  half of what it would ever take. Now a full freighter moves the spot price of any commodity at
  its target stock by at most 18 percent (`MAX_PRICE_MOVE_PER_FREIGHTER`, a fifth): 0.9 to 3.4
  percent for a raw resource, 10.5 percent for plates, wire and polymer parts, 18 percent for
  coolant cells and the advanced components.
- **Elasticity and spread** are unchanged: 1 (0.7 for the Moon's water) and 0.1 (0.15 for the
  advanced components). With the commission, selling a unit and buying it back loses 12 to 20
  percent, so hauling between the hubs pays only across a real price gap. At the seed stocks one
  such gap is wide, water from the Moon to Mars, and about a dozen full freighters close it.
  Coolant cells from the Moon to Mars leave at most 3.2 percent from level 4 of the Trade Dock on,
  and a tenth of one freighter closes that.
- **Hubs and contracts.** At its seed stock no hub sells a contract resource for less than the
  seed reward of its contract (the Moon asks 7,202.5 credits for a rig kit against 7,200), so a
  hub is no source of deliveries while a reward is at its seed or below. When a reward rises
  because too little was delivered, the hubs' stocks become worth delivering, which is the
  buffer the hubs are meant to be.
- **What the hubs can pay out.** A hub is not a renewable source of credits (D8): from their seed
  stocks to full, all thirteen commodities together pay out about 83 million credits before
  commission, 59 million of them for advanced components and 1.4 to 4.5 million for each raw
  resource or component. In a world with a few dozen players the raw markets fill within days,
  their prices fall towards a fifth of the base price, and selling ore stops paying: the hubs
  then pay for what other players buy, and the contracts are the income that renews.
- `default_price_tolerance_permille` (10) is unchanged.

### `contracts.json`: delivery contracts and the Aldrin Cycler

Every week Mars or the Moon, in turn, opens a public delivery contract that pays credits for advanced
components, and the goods go to the Aldrin Cycler, which crosses the map once a week on a random
straight path between opposite sides ([ADR-0011](../docs/adr/0011-delivery-contracts.md),
[ADR-0022](../docs/adr/0022-one-contract-a-week-and-reputation.md)). This file holds the values of the weekly controller, the
gate, the cycler, the reputation, and per issuing hub the resources it requests. The file is validated and typed.
The world bootstrap and the event that opens each week create the contract weeks and the contracts
from it (`ensureContractWeek`, `docs/architecture.md`, section 4.18), and store the values each
contract and each cycler path was made with, so a change of the file applies to the contracts
created after it and never to an existing one. `GET /v1/contracts` shows them, and a station whose
Trade Dock has at least `min_trade_dock_level` delivers to them with a trip to the cycler
(`P6-18`, `docs/route.md`).

The controller values (ADR-0011, section 5), all whole numbers:

- `min_price_permille` (500) and `max_price_permille` (2000): the lowest and the highest reward
  per unit, in thousandths of the template's reference value, the `base_value_credits` of its
  resource in `resources.json`. The range of 0.5 to 2 times the reference value was decided by the
  owner. In credits it is `p_min = ceil(reference * min_price_permille / 1000)` to
  `p_max = floor(reference * max_price_permille / 1000)` (`templatePriceRange`): 4,500 to 18,000
  for `station_parts` and 3,600 to 14,400 for `rig_kits`. Both above zero, and the minimum at most
  the maximum.
- `target_fill_permille` (700, lowered from 850 by the owner on 2026-12-22): the part of the week after which a contract should be full. A
  contract filled earlier is followed by a larger one that pays less per unit, one not filled by a
  smaller one that pays more, and one filled in the last 30 percent of the week is
  repeated unchanged. From 500 to 900: 500 is the owner's "most of the week", and 900 keeps the target band
  a tenth of the week wide, so that a whole reward lies on target (`P6-15` found that the reward
  swings around a much narrower band).
- `max_step_permille` (1250): the largest factor, in thousandths, by which the reward may rise
  from one contract of a template to the next. It falls by at most the reciprocal. Above 1000.
- `min_daily_active_players` (1): the floor under the average number of daily active players, so
  an empty world still gets a contract. At least 1.
- `min_trade_dock_level` (5): the Trade Dock level from which a station may deliver, so contracts
  stay late-game content (decision D30). A level the Trade Dock can reach. The balancing pass
  (`P7-12`) raised it from 3, see the intent of the values below.

The cycler (ADR-0011, section 2):

- `cycler.seed`: a text that is not empty. With a week's `opens_at` it seeds the random path of that
  week, so the path of any week can be named in advance.
- `cycler.edge_margin_permille` (100): the part at each end of a map side where the cycler neither
  enters nor leaves, a whole number in `[0, 500)`. It keeps the path away from the corners.
- The cycler has no speed and no path length in the config: a path is drawn between two opposite
  sides of `world_bounds` (`map.json`) and flown in exactly one week. `cyclerPathExtremes` gives
  the shortest and the longest path a map allows and the matching speeds: with the current map and
  margin, 10,000 to about 12,806 units, so 0.99 to 1.27 units per minute. The Trade Dock freighter
  flies at 300 units per minute (`buildings.json`), and a reference rule requires it to be faster
  than the fastest cycler, so a freighter always meets it.

The reputation (ADR-0022), whole numbers above zero. A credit that a contract pays gives one point with the
operator of the issuing hub:

- `reputation.score_per_point` (1): what a point adds to the player's score on the leaderboard,
  where a credit of net worth counts as 1. A change reaches the stored scores at the next world
  bootstrap.
- `reputation.bonus_top_permille` (200): the part of a contract's contributors, from the top of its
  board, that gets a bonus when the week ends, in thousandths. It is rounded up, so at least one
  player gets it. At most 1000.
- `reputation.bonus_permille` (500): the bonus, in thousandths of the points that the player earned
  with that contract, rounded up.

The optional `sink_faucet_target` holds `min_permille` and `max_permille`, whole numbers above zero
with the minimum at most the maximum: a target range for the weekly ratio of the ledger's sink
entries to its faucet entries, in thousandths. The owner made it a
config value on 2026-12-15 ([ADR-0008](../docs/adr/0008-currency-and-ledger.md), amendment). No rule
enforces it: the economy harness (`P7-06`) and the final balance pass (`P8-08`) measure the ratio
against it. The balancing pass (`P7-12`) set it to 400 to 1000, and the
owner removed it on 2026-12-22: credits are only for trading with the hubs, so no sink has to match
the faucets. The file sets none today, and the harness still reports the ratio.

`issuers[]` lists each issuing hub once: `hub_id`, a hub of `hubs.json` whose contract account pays
the rewards, and `templates[]`, at least one. The templates of all issuers take turns in
the order of the file, one contract a week, so each contract's predecessor is the one of the same hub
and resource as many weeks before as there are templates. A hub lists
a resource at most once; two hubs may request the same resource, and a hub does not have to trade a
resource to request it. Each template has:

- `resource_id`: a resource of `resources.json` with the tag `advanced_component` (the owner
  decided that contracts request advanced materials).
- `seed_price_credits`: the reward per unit of the template's first contract, in its price range.
- `base_budget_credits`: the credits one contract can pay per daily active player (the owner's
  "base value"). A contract's budget is `floor(base_budget_credits * active_player_days / 7)` and
  its demand is the budget divided by the reward, rounded down. The smallest budget,
  `base_budget_credits * min_daily_active_players`, must buy at least
  `ceil(1000 / (1000 - target_fill_permille))` units at `p_max` (4 units with a target of 700), so
  that the smallest contract has a whole demand in the target band (ADR-0011, section 5).

Intent of the values (`P7-12`, with the budgets split again by `P8-08`). The Ares Freight Depot
(Mars) requests `station_parts` and the Tranquility Relay (the Moon) `rig_kits`, each seeded at its
reference value (9,000 and 7,200 credits). The controller values and the cycler are unchanged by the passes: the
price range and the target band are the owner's (D27, with the band widened from the last 15 to the
last 30 percent of the week on 2026-12-22), and the step, the player floor and the edge
margin had no reason to move (the final balance pass measured the step and the margin in the
harness and kept them, see "Final balance pass").

- **Budgets.** `base_budget_credits` is 4,600,000 for `station_parts` and 5,400,000 for
  `rig_kits`, so a first contract asks for 511 station parts or 750 rig kits per daily active
  player. They doubled on 2027-01-01, when the templates began to take turns (see the decision of
  that day). The history that follows is of two contracts a week. They were 5,000,000 and 3,100,000 until 2026-12-24, when they were tuned to what the bots
  of the live game deliver (see the end of "Final balance pass"). Before the balancing pass the budgets were 29,500,000 and 28,300,000 credits, the whole
  week of an assembler at level 5 for each template and each player: about 20 times a hub's stock,
  more than a station can mine the inputs of, and 5,780 times the starting grant of that time (10,000 credits) per player and
  week (the review of `P6-14`). The balancing pass set 4,500,000 and 3,600,000 credits, 500 units
  of each, and the final balance pass moved 500,000 credits from rig kits to station parts,
  because the bots of the harness were paid 0.97 times the reference value for a rig kit and 0.79
  times for a station part (the reason and the figures are under "Final balance pass"). The
  budgets have two anchors, both held by `balance.test.ts`:
  - Over two weeks, 750 rig kits are 9.3 percent and 511 station parts 7.6 percent of what one
    assembler at level 1 makes without a pause (`SEED_DEMAND_SHARE_OF_FACTORY_WEEK`, 7 percent to a
    third; the floor was a tenth before 2026-12-24). The daily active players include every new player and every player who is busy
    upgrading, so the average player delivers a small part of what one factory can make, and the
    range of the reward (0.5 to 2 times) moves the demand between half and twice those units.
  - The contracts can pay 5,000,000 credits per daily active player and week on average
    (`weeklyBudgetPerDailyActivePlayer`, checked by a test), 1.1 times the reference value of what
    one rig mines in a week of three sessions a day and two launches a session, 42 loads of
    109,500 credits (`WEEKLY_BUDGET_IN_RIG_WEEKS`, one to three). With docks at level 6, whose load
    of 650 units is worth 118,550 credits, it is 1.0 times, the bottom of the range. The renewable income of a player
    is thus of the size of what the player's station handles, not a multiple of it.
- **The floor is no sure profit.** The components of one rig kit are worth 5,350 credits and
  those of one station part 6,400, between the lowest reward (3,600 and 4,500) and the seed. A
  contract whose reward has fallen to the floor pays less than its inputs, so players leave it,
  it is not filled, and its reward rises again.
- **The gate** (`min_trade_dock_level`) is level 5, the first level of the Trade Dock that costs
  station parts, where it also gets its second freighter. A station that can deliver has built the
  whole chain to the assembler and has spent its first advanced components on itself, which is
  the order decision D30 asks for. At level 3 the gate was two short upgrades of a cheap building,
  within the first day of any player.
- **One budget per template.** Whether the budget should be one sum for all templates is
  an open question for the owner; the pass recommends keeping it per template (see
  "Recommendations for the owner").

The contract of one week can therefore pay at most 4,600,000 or 5,400,000 credits per daily active
player, its `base_budget_credits`, times the average number of daily active players of the
week before, at least `min_daily_active_players`.

The config package may not import the domain, so it computes the price range and the cycler's
extremes with its own copies of the formulas, and `apps/api/src/game-config-contracts.test.ts`
checks that they agree with `@beltwork/domain` (`contractPriceRange`, `cyclerPathFromRandom`) and
that the real freighter meets the fastest cycler.

### `help.json`: the help crates between players

A player picks one of a few crates of goods, and any other player can send it whole
([ADR-0023](../docs/adr/0023-help-crates.md)).

- `requests_per_day` (2): the requests a player may make a day. One that nobody answers counts, a
  withdrawn one does not.
- `reset_hour_utc` (0): when the day of every player starts.
- `request_open_hours` (12): a request that nobody answers for so long expires.
- `options` (3): the crates to pick from.
- `resources_per_crate` (2): the kinds of goods in a crate, which share its value equally. Each tier needs
  enough `resource_keys` to make `options` different crates.
- `reputation_permille` (1000): the belt reputation of the sender, in thousandths of the crate's value,
  so a point matches a credit as for the contracts.
- `crates[]`: one entry per station tier, in order: `min_value_credits` and `max_value_credits`, the
  range of the crate's value at the `base_value_credits` of its goods, and `resource_keys`, what it may hold.

| Tier       | Value (credits)  | Goods                                  |
| ---------- | ---------------- | -------------------------------------- |
| Outpost    | 2,000 to 4,000   | Raw materials                          |
| Settlement | 8,000 to 12,000  | Raw materials and components           |
| Colony     | 24,000 to 36,000 | Ores, components and rig kits          |
| Citadel    | 50,000 to 75,000 | Components, rig kits and station parts |

### `new-station.json`: starting kit of a new station

- `startup_buildings[]`: the pre-built core of a new station (roadmap decision D14), each with
  `building_id` (building id), `slot_index` (a whole number of at least 1) and `level` (a whole
  number of at least 1, at most the building's `max_level`). A building and a slot appear at most
  once, and the startup buildings must meet each other's prerequisites at their levels. The API
  also checks at boot that every slot is one of the 10 slots of a station (`STATION_SLOT_COUNT` of
  the HTTP contract). Used by: station creation, which places each one built and idle. The core
  is a fusion reactor, storage, a scanner and mining docks at level 1 (the scanner because the
  docks require it), so a new player can send a rig at once. Only stations created after roadmap
  item `P2-07` get it (roadmap section 3.8).
- `startup_resources[]`: `resource_key` (resource id) and whole `amount`. Used by: station
  creation. The kit pays for the two buildings that the refinery requires and the core lacks,
  life support and the radiators: 35 of its 50 metals, 20 of its 45 conductors and its 15 carbon
  materials. The other 25 conductors go to the refinery, since a first load of 150 units brings only
  8 (the kit held 25 conductors before 2026-12-22, when a load brought 30). Its 200 water pay the 80 of life support and the 40 of the radiators, and the 80 left
  keep the reactor and life support burning for more than seven hours, long after the first rig
  comes home with 22 more. The balancing pass (`P7-12`) kept the kit and changed the cost of the
  radiators to fit it.
- `starting_credits`: the starting grant, a whole number of credits of at least zero (0 by
  default). The treasury pays it into the wallet of every new player, as one `starting_grant`
  ledger transaction (ADR-0008). Zero opens the wallet with nothing in it and posts nothing. Used
  by: station creation. It was 10 000 until 2026-12-28, when the owner chose to start the game
  without credits: a new player sells before they buy. One load of the first rig is worth about
  27,000 credits, and no building costs credits, so the first session does not wait for it.

Pacing targets of the starter station: a new player who mines and builds sensibly has a refinery
within 20 minutes of the station's creation and a Trade Dock within 22, and builds life support
and the radiators from the kit while the first rig is away. The first-hour scenario
(`packages/domain/test/scenarios/first-hour.test.ts`) plays that player on this folder's config:
it builds what the refinery requires at once from the kit, keeps its rig mining the most frequent
asteroid template at the expected distance to the nearest one (559 map units for the common
chondrite of the current belt), and builds the refinery and then the Trade Dock as soon as it can
pay for them. With the current values life support is built 2.3 minutes in and the radiators 4.5
minutes in, the refinery is ordered when the first rig comes home, 6.2 minutes in, and built 9.6
minutes in, and the Trade Dock is ordered when the second comes home, 12.5 minutes in, and built 15.0
minutes in. With the 600 units that a rig carried before 2026-12-22, the first trip took 13.7 minutes
and the two buildings stood after 17.1 and 19.6. The station factor of `P4-04` does not change this: construction is not slowed. The
scenario also checks that the station never runs dry of water during the first session.
The first trip takes at most 7.5 minutes, so that a session of 15 minutes holds two
(`FIRST_TRIP_BUDGET_MS`). The targets are constants of that test (with `REFINERY_BUDGET_MS` and
`TRADE_DOCK_BUDGET_MS`) and not values of these files, since nothing in the game reads them. The balancing pass (`P7-12`)
owns them: it kept the 20 minutes, shortened the Trade Dock's 25 minutes to 22, and added the
target on the kit. An item that changes these files keeps the scenario within the targets and does
not move them: a change that breaks the scenario is fixed in the same pull request (roadmap
section 3.2).

### `objectives.json`: the guided first session

The objectives that the shell's sidebar lists for a new player (roadmap item `P8-01`). The list is
a guide, not a gate: nothing in the game waits for an objective, and an objective is done as soon
as the player's journal holds an entry that its goal names, whatever the order. Used by:
`GET /v1/objectives` (`docs/route.md`, section 1.13), which the web client shows.

- `objectives[]`: in the order the shell suggests them, each with `id` (unique), `title` (what to
  do, in a few words), `hint` (how to do it with what the web client shows: the page, the panel
  and the button) and `goal`. Neither text may name a contract, a delivery or the cycler
  (`CONTRACT_TERMS` of the schema).
- `goal.kind` and the journal entry that completes it:
  - `rig_reaches_asteroid`: a mining rig reached its asteroid (`station.mining.rig.arrived.v1`);
  - `building_built` with `building_id`: that building finished its construction
    (`station.building.construction.completed.v1`);
  - `building_upgraded` with `level` (2 or more) and an optional `building_id`: that building, or
    any building without one, finished an upgrade to `level` or higher
    (`station.building.upgrade.finalize.v1`);
  - `blueprint_produced` with `blueprint_id`: a factory job of that blueprint, continuous or batch,
    ran its first cycle (`station.factory.first_cycle.finished.v1`, or
    `station.factory.batch.finished.v1` for a batch of one cycle);
  - `hub_sale`: a freighter reached a hub and moved sale proceeds to the wallet
    (`station.trade.trip.arrived.v1` with more than zero credits released). A trip that only buys
    releases nothing and does not count.

  No kind matches a contract entry: contracts are late game (decision D30).

- `contract_steps[]`: the list "Unlock contracts", which the shell shows once every objective is
  done and until contracts are open. Same fields and goals as `objectives[]`, but its texts may name
  the contracts. The last step must be the upgrade of the Trade Dock to `min_trade_dock_level` of
  `contracts.json` (rule `contract-steps-end-at-contract-gate`), so change the two together.

The steps are what that level takes: it costs station parts, which the assembler makes from level 2
out of coolant cells, metal plates and wire spools. The assembler requires a refinery at level 2, and
life support bounds the level of both. The Trade Dock at level 4 requires the Station Thrusters. They cost rig kits and
station parts, and require the mining docks at level 3, which cost rig kits and require the scanner at level 2. The Trade Dock at level 5 requires storage at level 3. Station parts bought at a hub open the contracts too, and the
list then ends with a step undone.

Intent of the values: the list follows the first session of the first-hour scenario
(`FIRST_SESSION_TARGETS`, see `new-station.json` above) and leads to station upgrades, with the
sale at a hub as the way to turn a surplus into credits. The rig goes first, because its load pays for the
refinery; its hint asks for life support and the radiators
while it flies, which the starting kit pays for. The radiators come right after life support and
before the refinery, which requires them (`P4-08`, `P7-12`), so no refinery runs at the efficiency
floor. Metal Plating is the first blueprint of the refinery and the plates sell at Ares Freight Depot. The
first upgrade is any building to level 2, and the last objective any building to level 3: the
first three levels fit in a session (`P7-12`). Neither reaches the contract gate (level 5 of the
Trade Dock). The final balance pass (`P8-08`) left the list as it is.

### `bots.json`: bot players

The bot players that keep a young world alive ([ADR-0015](../docs/adr/0015-bot-players.md)). Used by:
the bots process (`apps/api/src/bots.ts`), and by the sizing of the contracts for one flag. No route
serves the file.

`population` sets how many bots play and how they come and go:

- `min_daily_active_players` (50): the floor. Bots fill the gap between it and the real players,
  guests included, of the last 24 hours. The number of active bots is higher than the gap,
  since every bot rests on two days a week (`rest_days_per_week` of its profile): 70 bots for a gap of 50. At 0 every bot retires.
- `surplus_tolerance` (2): bots above the need that are left alone, so that a count that moves by one
  or two players does not retire and create stations every day.
- `daily_replacement_permille` (30): the share of the active bots replaced by new ones per day. With
  70 bots it is about two a day, so a bot plays for about a month.
- `max_concurrent_sessions` (20): the most sessions at once. With the profiles below about three run on
  average, and more in the evening.
- `min_minutes_between_sessions` (60): the least time a bot stays away.
- `default_name_permille` (200): the share of the bots that keep the default name of a new guest, as
  many players do.
- `count_in_contract_budgets` (true): whether bots count as daily active players when the contracts of
  a week are sized (`contracts.json`). They deliver to the contracts, so a budget without them would
  leave less to the players. A change applies to the next week.

`ai` bounds the calls to the language model: `max_chat_calls_per_session` over every profile's own
range, `max_calls_per_day` for all bots in one UTC day, the number of `journal_entries` and
`chat_messages` in a prompt, the length of a bot's memory (`memory_max_chars`), and
`log_retention_days`, after which the recorded sessions, actions and calls are deleted.

`chat` sets how bots talk: `message_max_chars` (120), above which a message is not sent, and what one
look at the chat is for. While the last message of another player is younger than `fresh_minutes`
(45), `react_permille` (550) of the looks react to it. Of the others, `ask_permille` (600) ask
something and the rest tell something, about one of the `topics`, drawn at random.

`play` holds the numbers of the fixed rules that carry out a strategy, and `default_strategies` the
strategy that a new bot of each archetype starts with. The model changes it from session to session.
Three of the numbers are about drifting: `course_permille` (40), the chance that a look at a parked station with
thrusters sets a course, `course_min_units` (60), the shortest one, and `course_hub_distance_units` (1,500), the distance
from which the nearest hub may be the way to go.

Two more are about help crates (`help.json`): `help_ask_permille` (200), the chance that a look asks for one when the station
may, and `help_send_permille` (300), the chance that a look sends one that the station can spare.

`characters` is what the model writes the personality of a new bot from: groups of `traits`, of which
each bot draws one value per group. `personality_max_chars` limits the text, which is part of every
chat prompt of the bot. A change applies to bots created later.

`profiles[]` are the kinds of bots, drawn for a new bot in proportion to `weight`. The `market_hauler`
and the `station_builder` play the most sessions, so that some bots keep up with a busy player. The
`cycler_contractor` plays fewer: at six or more a day the contract rewards of the economy harness fall
to their lowest price. The schema
(`packages/game-config/src/schemas/bots.ts`) describes every field.

### `shop.json`: the store

What the game sells for real money: `vip`, the monthly subscription, and `deals`, each bought once,
and the free `daily_gift`. The `id` of each product is also the lookup key of its price in Stripe, whose amount and currency must be
`price_cents` (taxes included) and `currency`. `store_product_id` is the id of the product in the App Store
and in Google Play, which set their own prices. It never changes: both stores keep a used id forever.

`vip` also has:

- `build_speed_multiplier`: the time of a construction or an upgrade is divided by it, rounded up to
  a whole second. `1.2` builds 20% faster, so the time is 1/1.2 of the normal one.
- `ship_speed_multiplier`: multiplies `move_speed_units_per_min` of the mining rigs and of the
  freighters, to the hubs and to the cycler. Mining itself is no faster.
- `renewal_grace_hours`: how long VIP goes on after the end of a paid month while the subscription is
  due to renew. Stripe charges a renewal about an hour after the month ends; without this time, VIP
  would stop during that hour.
- `waiting_builds`: the constructions and upgrades that a VIP may have waiting behind the running
  one. `0` turns the queue off.
- `waiting_trips_per_rig`: the mining trips that a VIP may have waiting for each rig of the mining
  docks. `0` turns the queue off.

A job or a trip keeps the speed it started with, whether VIP starts or ends meanwhile. Both
multipliers are at least 1: VIP never slows a station down. Lowering a queue
keeps what already waits.

`daily_gift` is a free random gift that each player can take once between two resets, also while
nothing is sold:

- `unlock_objective_id`: the objective of `objectives.json` that makes the gifts available, for good.
- `reset_hour_utc`: the hour of the day, UTC, at which a new gift is ready for everyone at once. An
  untaken gift is lost, gifts do not add up.
- `credits_chance_permille`: the chance that the gift is credits. The rest is shared equally by
  `resource_keys`.
- `min_value_credits` and `max_value_credits`: what the gift is worth, both ends included. A resource
  counts at its `base_value_credits`, in whole units, and every amount in the range is equally
  likely: 1,000 to 2,000 credits are 10 to 20 water or 3 to 5 conductors. A test refuses a resource
  of which no whole number of units fits.

### `game_assets.json` and `page-assets.json`: standalone generated images

- `game_assets[]` / `page_assets[]`: `id`, `output_path` (repository-relative `.png`), `size`
  (`<width>x<height>`), `output_background`, `master_prompt`, `asset_visual_description` and the
  optional `variants` (`n` images `<id>_v1` to `<id>_v<n>`, written next to `output_path` with
  `_v<n>` before `.png`, with different seeds). Used by: `scripts/generate-assets.mjs` only. The
  game does not read these files.
- `game_assets.json` holds the unscanned asteroid (`ast_default`), the station (`default_station`),
  one hub icon per operator (`hub_mars`, `hub_moon`, under `apps/web/public/assets/icons/hubs`,
  roadmap `P7-09`) and the icon of the Aldrin Cycler (`aldrin_cycler`, under
  `apps/web/public/assets/icons/cyclers`, roadmap `P7-11`). The web client builds the path of a
  hub's icon from its operator (`getHubIconPath` in `apps/web/src/features/station/iconPaths.ts`),
  so a new operator needs an entry here, and the path of the cycler's icon with
  `getCyclerIconPath` of the same file.
- It also holds the four station tiers (`station_t1` to `station_t4`, 4 `variants` each): the
  floating deck of the station page seen whole, from a small platform with a few small buildings
  to a full citadel, so the map shows the same station as the station page (see `station_tiers`
  of `buildings.json`). The images in the repository are not generated from these entries: they
  are composed from the station page's own art (`apps/web/public/assets/station/`) and the
  building icons, so regenerating them would replace that match. It also holds one
  cycler per faction (`cycler_mars`, `cycler_moon`). One cycler serves both issuers each week
  (ADR-0011), so the faction is cosmetic: a hash of the week's id picks it (`cyclerFaction` in
  `iconPaths.ts`), every player sees the same ship that week, and `aldrin_cycler` stays the image
  while a faction's ship is not generated.
- The 16 commander portraits (`player_commander_v1` to `player_commander_v16`, under
  `apps/web/public/assets/icons/players`), one entry each since each is a different person. A
  player picks one on the account page; the profile's `portrait` is its number.
- How the client chooses among several images: `build/optimizedImages.ts` serves the list of
  icons whose PNG exists as the module `virtual:beltwork-icons`, and `iconPaths.ts` picks only
  among those (`getBuildingIconPath`, `getAsteroidIconPath`, `getStationIconPath`,
  `getCyclerIconPath`), so art that is not generated yet falls back to the base image instead of a
  broken one. A variant is picked from an FNV-1a hash of the entity's id.

## Power, heat, water and storage

[ADR-0007](../docs/adr/0007-station-constraints.md) fixes the rules that roadmap items `P4-02` to
`P4-05` implement, and names one source for every number. Its section 11 lists every power and heat
key of `buildings.json` with what happens to it. The storage numbers are read since `P4-02`, the
power and water numbers since `P4-03`, the heat numbers and the floor since `P4-04`, and the life
support gate and the dry life support rule since `P4-05`.

Storage works in whole cubic centimetres. The capacity is the stat that
`station_constraints.storage_capacity_stat` names, summed over the buildings that scale it at their
level and rounded down to whole cm3: storage holds 10 m3 at level 1, 16 at level 2 and 406 at level 12, and a
station without storage holds nothing. The use is the sum of `amount * base_volume_m3` over the
inventory. While the use is above the capacity (exactly full is not over), no factory cycle starts
(the job is blocked with `storage_full`) and no mining rig is launched, but everything that arrives
(a rig's cargo, the outputs of a cycle) is added in full.

Water and power work in whole units too. Every built building with `consumes_per_sec` burns each
resource continuously, in millionths of a unit per millisecond (the rate per second times 1 000),
and the part of a unit already burned is the inventory row's consumption remainder. The reactor
generates its `power_generation_kw` at its level while it has water and its `dry_power_kw` once
the water is gone. While `n` rigs are away, at least one, the mining docks draw
`(active_kw + n * active_kw_per_rig) * active_kw_scale_per_level ^ (level - 1)` kW (roadmap item
`P5-07`, 6 kW per rig), and their idle draw while no rig is away. Draws
are in whole watts. The power factor is
`min(1000, floor(1000 * generation / demand))` in thousandths.

Heat works in whole thousandths of a heat unit per second. Every building makes its `idle_hps`,
a running factory the `base_heat_hps` of its blueprint scaled to its level, the mining docks their
`active_hps` while a rig is away, and the reactor its `active_hps` while it has water, each scaled
to the level; the radiators remove their `heat_dissipation_hps` at their level and make no heat
of their own. The heat factor is `min(1000, floor(1000 * dissipation / heat))` in thousandths. A
factory cycle that starts runs at the station efficiency factor
`max(floor, min(power factor, heat factor))`, with the floor of
`station_constraints.efficiency_floor`, so a station without a reactor or without radiators runs
its factories at the floor. While life support is dry (its water and the water's consumption
remainder are both zero) the factor is the floor whatever power and heat. A running cycle keeps its
speed.

| Number                                   | Single source                                                                                                                                            | Read from        |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| Power generation with water              | reactor `level_scaling` stat `power_generation_kw`                                                                                                       | `P4-03`          |
| Power generation without water           | reactor `operational_rules.dry_power_kw` (added by `P4-03`)                                                                                              | `P4-03`          |
| Idle draw and idle heat                  | `power_rules.idle_kw` and `heat_rules.idle_hps` of every building                                                                                        | `P4-03`, `P4-04` |
| Active draw and heat of a factory        | blueprint `base_power_kw` and `base_heat_hps`, times the factory's `active_kw_scale_per_level` and `active_hps_scale_per_level` to the power `level - 1` | `P4-03`, `P4-04` |
| Active draw and heat of the mining docks | its `power_rules.active_kw` and `heat_rules.active_hps`, scaled the same way                                                                             | `P4-03`, `P4-04` |
| Draw of each rig away                    | mining docks `power_rules.active_kw_per_rig`, scaled the same way (added by `P5-07`)                                                                     | `P5-07`          |
| Heat of the reactor while it has water   | its `heat_rules.active_hps`, scaled the same way                                                                                                         | `P4-04`          |
| Heat dissipation                         | the stat named by `station_constraints.heat_dissipation_stat`: radiators `level_scaling` stat `heat_dissipation_hps`                                     | `P4-04`          |
| Efficiency floor                         | `station_constraints.efficiency_floor` (added by `P4-04`)                                                                                                | `P4-04`          |
| Water burn                               | `operational_rules.consumes_per_sec` of the reactor and life support                                                                                     | `P4-03`, `P4-05` |
| Life support role and the factory gate   | the stat named by `station_constraints.factory_gate_stat`: life support `level_scaling` stat `max_factory_level_gate`                                    | `P4-05`          |
| Storage capacity                         | the stat named by `station_constraints.storage_capacity_stat`: storage `level_scaling` stat `inventory_capacity_m3`                                      | `P4-02`          |
| Storage use of a unit                    | resource `base_volume_m3`                                                                                                                                | `P4-02`          |
| Power check on a mining launch (D34)     | `station_constraints.launch_power_check`, a boolean (added by `P4-03`; `P7-12` decided true)                                                             | `P4-03`, `P5-07` |

`P4-03` deleted the power keys that this table does not name: the reactor's `power_rules.active_kw`
and its scale, the factories' own `active_kw`, and the `active_kw` and scale of storage, life
support, scanner and radiators. `P4-04` deleted the heat keys that it does not name: the factories'
own `active_hps` and every active heat key of storage, life support, scanner and radiators, and
the radiators' negative idle heat became 0, because their dissipation is the stat.
`station_constraints` is the block of `buildings.json` that names the stats the rules read, as
`rig_slot_stat` and `speed_scaling_stat` do; `P4-02` added it with `storage_capacity_stat`,
`P4-03` added `power_generation_stat` and `launch_power_check`, `P4-04` added
`heat_dissipation_stat` and `efficiency_floor`, and `P4-05` added `factory_gate_stat`.

### Pacing targets of the station constraints

The constraint pass (roadmap item `P4-08`) set the storage volumes, the water burn and the
radiators' dissipation so that storage, power, heat and water pace the first days of play, and the
balancing pass (`P7-12`), which owns these targets, kept the storage, power and heat targets and
moved the two water targets (a twentieth instead of a tenth, a night of eight hours instead of
three hours). The storage and water targets moved again on 2026-12-22, when the cargo of a rig began
to grow with the docks. Each target is a constant of a scenario test in `packages/domain/test/scenarios/`,
not a value of these files, since nothing in the game reads it, and each has a test that a config
which misses it fails. The tools that compute the figures (`constraints.ts`) are pure functions of
a config, so the review (`P7-13`) and the final balance pass (`P8-08`) can run them on the values
they try, and may move a target together with the values in the same pull request.

| Target                                                                                                                                                                                                                    | Figure with these files                                                                                                                                                 | Scenario               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| Storage holds between 5 and 30 full loads of the most frequent asteroid by a rig of docks at its own level (`STORAGE_RIG_LOADS`).                                                                                         | 7 to 9 loads up to level 3, 29 at level 10. At level 1: 10 m3 against 150 units of common chondrite of 9 250 cm3 on average (1.39 m3).                                  | `constraints.test.ts`  |
| Storage one level below holds the cost of every level, storage's own included.                                                                                                                                            | The tightest is level 10 of the assembler: 109 m3 against 226 m3.                                                                                                       | `constraints.test.ts`  |
| The station of the first session (the core, life support, radiators, a refinery and the Trade Dock at level 1) runs its refinery at full speed with a rig away, at level 1 or 2 and with any blueprint.                   | Heat of at most 7.19 hps (a refinery at level 2 filling coolant cells) against the 7.5 hps of the radiators at level 1. Power at most 62.2 kW against 120 kW.           | `constraints.test.ts`  |
| A second factory (the assembler at level 1, with the refinery and life support at level 2 that it requires) slows the station by heat with a rig away, and radiators at level 3 restore full speed. Power is never short. | Station factor from 807 to 900 with every pair of blueprints at radiators level 1, up to 1000 at level 2 for some pairs, and 1000 for all at level 3.                   | `constraints.test.ts`  |
| The reactor and life support burn at most 6 percent of the water that the first rig brings home per hour of mining (`MAX_BURN_SHARE_OF_RIG_WATER`).                                                                       | 10.8 water an hour (0.002 and 0.001 per second) against about 212: a load of 22 water every 6.2 minutes.                                                                | `constraints.test.ts`  |
| The water left by the first session, and later one load of docks at level 6, keeps the reactor and life support supplied for a night, at least 8 hours (`NIGHT_HOURS`).                                                   | 13.1 hours (142 water) and 9.0 hours (97 water). The rates of the constraint pass miss both.                                                                            | `constraints.test.ts`  |
| The first session never runs dry of water.                                                                                                                                                                                | The station holds 142 water when its last rig of the session is home. A kit of 80 water misses the target.                                                              | `first-hour.test.ts`   |
| A station left alone for 7 days with a continuous job comes back with nothing lost and its reactor on its baseline, and one rig launch restores full power within one trip, for at least 2 hours.                         | The 80 kW baseline carries the launch, and the trip of 6.2 minutes brings 22 water, enough for 2 hours and many more trips. With a baseline of 0 the launch is refused. | `offline-week.test.ts` |

The values that serve these targets:

- `resources.json` `base_volume_m3`: ten times the values before `P4-08` (from 7 000 cm3 for
  conductors to 40 000 cm3 for station parts), so a unit is a crate of 7 to 40 litres. Before the
  constraint pass storage at level 1 held more than a hundred loads. The capacity fell on 2026-12-29.
- `buildings.json` `consumes_per_sec`: water at 0.002 per second in the reactor and 0.001 in life
  support. The rates before the constraint pass (0.05 and 0.03) burned 288 water an hour, more
  than half of what a rig brings home. Those of the constraint pass (0.005 and 0.003) made a rig
  load last three hours, so a player who came back after a night found the station dry and its
  factories at the floor every morning, which the pillar of offline progress does not want. Now a
  day costs 259 water, which a player can stock, and a week away costs 1,814 (18 m3), which storage
  holds from level 3. Water stays an input that matters through the coolant blueprints, which take 8 to
  14 water a cycle.
- `buildings.json` radiators `heat_dissipation_hps`: 7.5 at level 1 (3.6 before the constraint
  pass), growing by 1.15 per level. With 3.6, one refinery was slowed to 72 percent with the rig
  home and 55 percent with it away (ADR-0007, example 1, rows a and b).
- Unchanged and checked by the scenarios: the reactor's `power_generation_kw` at level 1 (120 kW)
  and `dry_power_kw` (80 kW, above the 79 893 W bound of the launch check), the
  `efficiency_floor` (0.25) and the starting water (200).

The pre-built core of decision D14 still has no radiators: the first session builds them from the
kit, before the refinery that requires them (see `new-station.json` above).

### Pacing targets of the economy and the progression

The balancing pass (`P7-12`) added these targets for the values it decided. They work like the
targets above: each is a constant of `packages/domain/test/scenarios/balance.test.ts`, the tools
that compute the figures (`balance.ts`) are pure functions of a config, and each target has a test
that a config which misses it fails, most of them with the values of before the pass. The review
(`P7-13`) added the target of the raw resources. The final balance pass (`P8-08`) added two
targets of the market guards, removed with the guards on 2026-12-17 (ADR-0013). Its one target that needs a run of the harness is not in this table:
it is in `packages/domain/test/harness/tuning.test.ts` and under "Final balance pass".

| Target                                                                                                                                                                                            | Figure with these files                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The outputs of one cycle of every blueprint are worth 1.3 to 2.2 times its inputs at reference values (`RECIPE_VALUE_RATIO`).                                                                     | 1.35 (rig kits) to 2.1 (Emergency Coolant Pack). Before the pass rig kits and station parts were at 0.5 and 0.51.                                                                                                                 |
| The share of every raw resource in an average haul is 0.4 to 1.6 times its share in the raw units that the contract resources take (`RAW_SUPPLY_TO_DEMAND`, added by `P7-13`).                    | Water 1.59, metals 1.16, conductors 0.46 and carbon materials 1.03. With the rig kit recipe of before the review, carbon materials are at 2.5.                                                                                    |
| At its lowest reward a contract pays less than the inputs of a unit, and at its seed more. The seed is the reference value.                                                                       | Rig kits: 3,600, 5,350 and 7,200 credits. Station parts: 4,500, 6,400 and 9,000. Before the pass the seeds (2,400 and 3,000) were below the inputs (4,800 and 5,900).                                                             |
| One full freighter moves the spot price of any commodity at its target stock by at most a fifth (`MAX_PRICE_MOVE_PER_FREIGHTER`).                                                                 | 0.9 to 18.1 percent. Before the pass one freighter bought a hub's whole stock of an advanced component.                                                                                                                           |
| Every base price of a hub is 0.8 to 1.4 times the reference value of its resource (`HUB_BASE_PRICE_RATIO`).                                                                                       | 0.8 (the Moon's water) to 1.4 (Mars's water).                                                                                                                                                                                     |
| At its seed stock no hub sells a contract resource below the seed reward of its contract.                                                                                                         | The lowest ask is 7,202.5 credits for a rig kit at the Tranquility Relay, against 7,200.                                                                                                                                          |
| The contracts can pay, per daily active player and week on average, one to three times the reference value of what one rig of docks at level 6 mines in that week (`WEEKLY_BUDGET_IN_RIG_WEEKS`). | 5,000,000 credits against 42 loads of 118,550: 1.0 times. Before the pass, 12 times.                                                                                                                                              |
| A first contract asks, per daily active player, for 7 percent to a third of what one factory at level 1 makes between two contracts of its template (`SEED_DEMAND_SHARE_OF_FACTORY_WEEK`).        | 750 rig kits, 9.3 percent, and 511 station parts, 7.6 percent, of two weeks (a contract a week each until 2027-01-01: 430 and 555 after `P8-08`, 500 of each before it). Before the balancing pass, 1.5 times that week for each. |
| Deliveries open at a Trade Dock level that costs an advanced component (D30).                                                                                                                     | The gate is level 5, the first level that costs station parts. Before the pass it was level 3.                                                                                                                                    |
| One load of docks at level 6 keeps a refinery at level 1 working for 1.5 to 3 hours (`REFINERY_HOURS_PER_RIG_LOAD`).                                                                              | 1.8 hours: 35 cycles of plates, 4 of wire and 16 of polymer parts. Before the pass, 51 minutes.                                                                                                                                   |
| Levels 1 to 3 of every building take at most 15 minutes each (`IN_SESSION_LEVEL`, `IN_SESSION_MINUTES`).                                                                                          | At most 12.5 minutes, level 3 of the assembler.                                                                                                                                                                                   |
| No level takes longer than 12 hours (`LONGEST_LEVEL_HOURS`).                                                                                                                                      | 11.4 hours, level 12 of storage. The longest level 10 is the assembler's, 8.6 hours.                                                                                                                                              |
| Every level of every building together keeps the construction queue busy for 80 to 160 hours (`TOTAL_QUEUE_HOURS`).                                                                               | 132.6 hours. Before the pass, 33.7 hours.                                                                                                                                                                                         |
| The busiest station at the highest levels runs at full speed, and is slowed with the reactor or the radiators two levels below their highest.                                                     | Reactor at level 8: 98 percent (87 with five rigs). Radiators at level 8: 90 percent. Before the pass the reactor at level 5 carried everything.                                                                                  |

## Balancing pass: the first iteration

Roadmap item `P7-12` (decision D33) decided every content value in one pass. Its brief is the
owner's: an interesting game that is not too complex. This section states how the pass read that
brief, what it decided where the owner left the choice to it, and what it recommends. The figures of this section and of the two after it are those of
their date: the owner's decisions of 2026-12-22 changed some (see the last section before the notes).
The values themselves and the intent of each are in the section of each file above, and the list of every
changed value, old and new, is in the description of the pull request of `P7-12`.

### The design in short

- **One station, three questions per session.** What do I mine (the asteroid that holds what I
  lack), what do I run (the blueprint my stock needs), and what do I build next. The pass tuned
  values so that each has more than one good answer: asteroids differ in what they hold, the
  refinery and the assembler compete for the same components, and every building's level pays for
  something (the dead levels of the reactor are gone).
- **Sessions of 5 to 15 minutes, progress in between** (GDD, section 11). A rig trip takes about 14
  minutes, so a session launches each rig twice. The cycle times make those two loads last until
  the next session, the water burn makes one load last a night, the first three levels of a
  building fit in a session, and the upper levels take hours up to one night.
- **The first session** builds life support and the radiators from the kit, the refinery and the
  Trade Dock from the first rig load, all within 20 minutes, and cannot build a refinery that runs
  at the floor.
- **The middle game is the station.** Levels cost resources and time only (D8). From level 5 they
  cost station parts, and each further rig slot costs rig kits, so the assembler's products have a
  use before any contract. Conductors are the scarce resource, which gives the scanner, the choice
  of asteroid and the Moon's hub their purpose.
- **Value is added at every step.** Refining and assembling raise the reference value by a third
  to a factor of two, and a freighter carries units, so a station earns more per trip the further
  it processes what it sells.
- **Credits come from the hubs first and from the contracts later.** The hubs pay a bounded total
  (about 83 million credits from their seed stocks to full), mostly to the first sellers, and
  after that only what other players buy. The contracts are the income that renews, 5.0 million
  credits per daily active player and week at most (8.1 million before 2026-12-24), open from Trade Dock level 5. They are sized
  to what a station handles in a week, not to what an assembler could make if it never stopped.
- **What was not changed.** The rules, the ten resources, the nine buildings, the five asteroid
  templates and their compositions, the map, the starting kit and grant, the rig and the
  freighter, the storage volumes and capacity, the power and heat of the blueprints, and the
  controller values of the contracts. Nothing was removed: the one recipe that offered no
  decision, Emergency Coolant Pack, was retuned into the second way to coolant cells.

### The four choices the owner left to the pass

1. **A mining launch needs power: `launch_power_check` stays true (D34).** The rule that the
   reactor must carry the rigs it sends is the one thing that ties mining to the reactor, since a
   shortfall of power otherwise slows only factories (D6), and it is what gives the dry baseline of
   D17 its meaning. With these values it never refuses a station that has water and a reactor at
   level 3 or above, and a reactor at level 1 carries every rig of docks at any level. It does
   limit a station that has run dry: the 80 kW baseline carries one rig from docks at any level
   and two up to level 7, so a player who comes back to a dry station with
   large docks sends one or two rigs for water first and the others one trip later. That is a
   small cost of running dry and the game says why (`insufficient_power`). Turning the check off
   would make the baseline a value that nothing reads while life support is built.
2. **No goods are sold only by hubs.** A commodity with `hub_buys` false is a stock that only
   falls: hub stock does not drift (D21), so what the hubs hold of such a good at the seed is all
   the world will ever get, and the schema bounds what one commodity can take in at 10 billion
   credits. Upper upgrades that need such a good would be cheap for the first players and
   impossible for the last, in a game whose pillars say that no player loses through another. The
   first iteration therefore has none, and upper levels cost station parts, which every station
   can make. The recommendation below says what would make such goods work.
3. **The commission has a floor of 3 percent (`min_commission_rate` 0.03).** The commission and
   the spread are the two sinks that every trade pays, so the floor guarantees that no later
   retune of the Trade Dock's curve gives a free sale. The dock's own rate reaches the floor at its
   highest level and never goes below it: 7.5 percent at level 1, half a point less per level, 3
   percent at level 10. The floor therefore binds nowhere today, and every level of the dock
   lowers the rate.
4. **The target of sinks to faucets is 40 to 100 percent of a week's faucets
   (`sink_faucet_target` 400 to 1000).** The ledger counts every hub sale, contract reward and
   starting grant as a faucet and every hub purchase and commission as a sink. Above 1000 the money
   supply shrinks, so 1000 is the upper bound. The GDD's first idea was 80 to 100 percent, which
   these rules cannot reach in a steady state: if the players who deliver spent every credit of
   their rewards at the hubs, the players who sold them those goods would keep the proceeds, and
   the ratio would be near 55 percent. 400 is the floor below which credits pile up unused and the
   hubs have stopped being an exchange between players. The harness (`P7-06`) reports each week
   against the range and no rule enforces it.

### Recommendations for the owner

These are questions the pass may not decide. Each states what the pass would do and why.

1. **Radiators and the pre-built core (D14): keep the core as it is.** The roadmap asked whether
   radiators belong in the core, because a refinery without them runs at a quarter of its speed.
   The pass removed that trap without touching D14: the refinery now requires radiators, and the
   kit pays for them in the first minutes. Building them is a useful first lesson (heat exists,
   and a building answers it), and a core with radiators would leave the kit with nothing to pay
   for but life support.
2. **The station scan guarantee (`P5-04`): turn it on, with `min_asteroids` 1.** Without it a
   station can be stranded. A new station in a corner of the map has about two asteroids within
   its first scan range on average, so about one in ten has none, and it cannot pay for a larger
   scanner from its kit. Later, a station in a quiet world that has emptied its range gets no new
   asteroid there, because a new one appears only when another is emptied, anywhere on the map.
   The larger deposits of this pass delay that by weeks and do not prevent it (the deposits are
   small again since 2026-12-28, and the guarantee is 5). One guaranteed
   asteroid of a random template keeps every station playable and leaves the scanner its purpose,
   which is choice. The value stays off in this pass because the question is the owner's. The owner turned
   it on on 2026-12-22.
3. **Contract budgets: keep one budget per template.** The two resources have different reference
   values and recipes, and the controller balances each contract from its own predecessor (D27).
   One shared budget for a week would need a rule that splits it, and the split would move one
   contract when players change what they do for the other.
4. **Credits need a sink that renews.** This is the main open point of the economy. Credits buy
   only what hubs hold, hubs hold only their seed and what players sold them, and buildings never
   cost credits (D8), so a player who delivers every week earns more than the hubs can ever sell
   back. Prices do not rise with the money supply (they follow stock), so nothing breaks, but
   credits slowly turn into a score. The GDD names the answer, goods that only Mars and the Moon
   make and that upper upgrades need. With the present rules such goods run out (choice 2 above).
   They would work with one rule change, which is the owner's to decide: a commodity that the hub
   never buys and whose stock comes back over time, or is not counted at all, so that its price is
   a fixed toll. With that rule the pass would add one such good, ask for it from level 8 of every
   building, and price a whole station's need at a few weeks of contract income. It would also
   need a generated icon. The cosmetics and boosts of the GDD (section 7.6) are the other sinks
   that renew.
5. **Hub stocks do not grow with the number of players.** Budgets scale with the daily active
   players and hub stocks are fixed, so the same hubs are deep for five players and shallow for
   five hundred. The first values suit a world of a few dozen players. The final balance pass
   (`P8-08`) should size them from the harness and the real player count.
6. **Mining is the limit of a casual player, on purpose.** A rig brings 600 units and has to be
   sent again by hand, so a player with three short sessions a day mines far less than the
   factories can use. The pass slowed the factories to match and kept the rig as it is. If the
   owner wants longer absences to pay more, the lever is a rig that makes several trips (a rule),
   not a value.

## Review of the balancing pass

Roadmap item `P7-13` (decision D33): a second agent, which did not write the pass, checked the
values above against published game design references and against comparable games. It looked for
dominant strategies, dead resources and buildings, chains longer than their reward justifies,
early-game walls, price parameters that let one trip empty or fill a hub, and complexity that adds
no decision. Every finding below is applied, rejected with a reason, or put to the owner as a
question. The review kept the owner's decisions (D8, D14, D21, D22, D27, D30, D34) and changed no
rule and no schema.

### What the review changed

| File              | Value                                          | Before | After      |
| ----------------- | ---------------------------------------------- | ------ | ---------- |
| `blueprints.json` | `assemble_rig_kits` input `metal_plates`       | 8      | 4          |
| `blueprints.json` | `assemble_rig_kits` input `polymer_parts`      | 4      | 10         |
| `balance.test.ts` | New target `RAW_SUPPLY_TO_DEMAND` (finding R1) | none   | 0.4 to 1.5 |

Figures that follow from the two values: the outputs of Rig Kit Assembly are worth 1.35 times its
inputs (1.37 before), the components of one rig kit are worth 5,350 credits (5,250 before), and one
cycle takes the components of 367 seconds of refinery cycles (341 before). Every target of the two
tables above still holds, and no other value moved.

### Sources

The review read each source through a tool that summarises a page, so a statement below gives what
the source says in the review's own words unless it is in quotation marks.

| Id  | Source                                                                                                                                                                                                                        | What the review took from it                                                                                                                                                                                                                 |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S1  | Anthony Pecorella, "The Math of Idle Games, Part I", Game Developer, 2016. <https://gamedeveloper.com/design/the-math-of-idle-games-part-i>                                                                                   | Progression games let costs grow exponentially while production grows more slowly, so each level takes longer to pay back, and balancing sets how long.                                                                                      |
| S2  | Anthony Pecorella, "The Math of Idle Games, Part II", Game Developer, 2016. <https://gamedeveloper.com/disciplines/the-math-of-idle-games-part-ii>                                                                            | Keeping the early tiers of a progression relevant is one of the main balance problems.                                                                                                                                                       |
| S3  | Leigh Alexander, "GDC 2012: Sid Meier on how to see games as sets of interesting decisions", Game Developer, 2012. <https://gamedeveloper.com/design/gdc-2012-sid-meier-on-how-to-see-games-as-sets-of-interesting-decisions> | A choice where the player always takes the same option is not interesting. Interesting choices have a tradeoff and depend on the situation. Early choices that can ruin later play need care.                                                |
| S4  | Zachary Booth Simpson, "The In-game Economics of Ultima Online", Computer Game Developer's Conference, 2000. <https://gwern.net/doc/economics/mechanism-design/1999-04-07-simpson-theingameconomicsofultimaonline.html>       | A closed loop of resources ran dry through hoarding. Shopkeepers that bought everything players made ended with piles nobody wanted. The fixes were a constant faucet, drains, and purchases limited per hour.                               |
| S5  | Simon Ludgate, "The F-Words Of MMOs: Faucets", Game Developer, 2011. <https://gamedeveloper.com/design/the-f-words-of-mmos-faucets>                                                                                           | The faucets that matter most are of goods, not of currency: what players gather as a by-product is sold until its price reaches the floor. Drains of goods matter more than drains of cash: items should be something players buy regularly. |
| S6  | Tina Lauro Pollock, "MMO Mechanics: Economic stagnation in MMO economies", Massively Overpowered, 2015. <https://massivelyop.com/2015/09/13/mmo-mechanics-economic-stagnation-in-mmo-economies/>                              | When goods and money flow in faster than the sinks drain them, markets stagnate, and the climb gets steeper for new players.                                                                                                                 |
| S7  | Joris Dormans, "The Designer's Notebook: Machinations, A New Way to Design Game Mechanics", Game Developer, 2012. <https://gamedeveloper.com/design/the-designer-s-notebook-machinations-a-new-way-to-design-game-mechanics>  | An economy is sources, drains and converters joined by feedback loops. Investing in production is a positive loop, and simulated players show whether a strategy is dominant.                                                                |
| S8  | Cornell University, CS 3152, lecture 7, "Economies & Balance", 2013. <https://cs.cornell.edu/courses/cs3152/2013sp/lectures/07-Balance.pdf>                                                                                   | The price of a resource should reflect its power. An underpriced option is the one every player takes, and it narrows the variety of play.                                                                                                   |
| S9  | Wodtke, "What we talk about when we talk about game balance", slides headed "cs247", 2019. <https://eleganthack.com/wp-content/uploads/2019/06/GameBalance.pdf>                                                               | "All game options must be worth using sometimes and the cost must be commensurate with payoff."                                                                                                                                              |
| S10 | EVE Development Team, "Resource Distribution Update", EVE Online, 2020. <https://www.eveonline.com/news/view/resource-distribution-update>                                                                                    | A comparable mining and trading game moved its ores between kinds of space so that each kind is the main supplier of some minerals, to "give value to all space", and to reduce inventory.                                                   |
| S11 | Galactic Tycoons wiki, "Buildings". <https://wiki.galactictycoons.com/mechanics/buildings>                                                                                                                                    | A comparable space economy game: a level costs the base materials times a multiplier that grows from 1.34 at level 2 to 2.52 at level 8, a gentle curve for a game whose buildings have up to 1,000 levels.                                  |
| S12 | Tejas Jasani, "How big games use Appointment Mechanics to get gamers keep coming back", Game Developer, 2017. <https://gamedeveloper.com/design/how-big-games-use-appointment-mechanics-to-get-gamers-keep-coming-back>       | Timers of several lengths (3, 4, 8 and 24 hours in Clash Royale) let a player choose the one that matches the next return. Games that punish a missed return do it to pull players back.                                                     |
| S13 | 1kx, "Sinks & Faucets: Lessons on Designing Effective Virtual Game Economies". <https://medium.com/1kxnetwork/sinks-faucets-lessons-on-designing-effective-virtual-game-economies-c8daf6b88d05>                               | "Stuff in ~= Stuff out." The sinks that last are the recurring ones, such as repairs, tolls and a tax on every trade.                                                                                                                        |
| S14 | Hakk Games, "Price elasticity", development article of Mercatorio, 2024. <https://www.moddb.com/features/price-elasticity>                                                                                                    | A comparable trading game: a price falls step by step as volume is added, and recovers afterwards as demand adjusts.                                                                                                                         |
| S15 | Gameforge, "OGame construction guide". <https://gameforge.com/en-GB/games/ogame-construction-guide.html>                                                                                                                      | A comparable real-time management game advises raising the mines first, because a level of production pays in every hour that follows.                                                                                                       |

### Findings

**R1. Carbon materials were a resource without a use, and the Carbonaceous Body an asteroid
nobody had a reason to mine. Applied.** An average haul holds 27 percent carbon materials. The raw
units that the two contract resources take (500 rig kits and 500 station parts, each by the main
recipe of its chain) held 9 percent, and the buildings ask for 20 percent of their raw costs in carbon. The belt therefore held three times the carbon that the late game uses. The Carbonaceous
Body, one asteroid in four, is the best source of carbon and of nothing else: its load is worth 16
percent less than that of the common asteroid, it is mined 5 percent slower, and the common
asteroid already brings 150 carbon a load. An option that is never the right choice is not a
decision (S3, S9), a by-product without a use is sold until its only market is full (S5), and a
comparable game redistributed its ores for the same reason (S10). Beltwork has one more effect: an
asteroid is replaced only when it is emptied (`map.json`), so the asteroids nobody mines stay and
their share of the belt grows. The fix is in the recipe, not in the belt: Rig Kit Assembly takes 4
plates, 6 wire spools and 10 polymer parts (8, 6 and 4 before). Rig kits are now the product of
carbon and conductors, and station parts the product of metals, conductors and water, so which
asteroid to mine depends on which of the two a station makes. The belt now holds 1.25 times the
carbon, 1.07 times the metals and 1.32 times the water that the contract resources take, and 0.47
times the conductors, which stay the scarce resource as the pass intends. The new target
`RAW_SUPPLY_TO_DEMAND` (0.4 to 1.5, `rawResourceBalance` of `balance.ts`) holds this, and its
second test shows that the recipe of before the review misses it with 3.0 for carbon. The change
also gives the two coolant recipes a sharper tradeoff, since the polymer parts of Emergency
Coolant Pack are now what rig kits need.

**R2. No blueprint dominates. Checked, no change.** A refinery cycle adds 37,700 to 42,500 credits
of reference value per hour whatever the blueprint, and an assembler cycle 44,400 to 52,000. What
to run is therefore decided by what the station holds and needs, which is the situational choice
S3 asks for, and not by one recipe that always pays best. Emergency Coolant Pack, which the pass
named as the first candidate for removal, stays: it has the cheapest inputs (2,000 credits against
2,200 for the same 6 cells) but takes the assembler's time, and after R1 its polymer parts compete
with rig kits.

**R3. No chain is longer than its reward justifies. Checked, no change.** The longest chain has
three steps (raw resource, component, advanced component), with four raw resources, four
components and two advanced components. From raw resources to the advanced component the
reference value grows 2.2 times for rig kits and 2.25 times for station parts, and each step is a
converter with a visible gain (S7). The games this one is compared with run far longer chains.

**R4. The upgrade curves follow the usual shape. Checked, no change.** A level costs 1.5 to 1.62
times the level below and multiplies its stat by 1.09 to 1.15, so each level takes longer to pay
back, which is the shape S1 describes: a refinery level pays for itself in about 9 hours of cycles
at level 2 and in about 170 hours at level 10. With 8 to 12 levels per building the steep
multiplier is right, where a game with up to 1,000 levels uses a gentle one (S11). A rig slot pays
back far sooner than a factory level (1.2 rig loads at docks level 3, 18 loads at level 9), so the
mining docks are the clear first investment, as in S15. This is acceptable here because every slot
costs rig kits and every level from 5 on costs station parts, so the docks cannot be raised
without the factories.

**R5. The last level of the mining docks and of the Trade Dock buys little. Not applied, for
`P8-08`.** Level 10 of the docks costs the reference value of 2.4 million credits and 7.3 hours and
adds no rig, only 9 percent of mining speed (a haul mined in 4.6 minutes instead of 5.0). Level 10
of the Trade Dock costs 1.9 million and lowers the commission from 3.5 to 3 percent with no new
freighter. Cost should be commensurate with payoff (S8, S9). The review did not change them:
the slots rose every second level from level 3 by the form of the stat
(`per_level_add_every_n_levels`), so moving a slot to level 10 needed a schema change (`first_add_level`
allows it since 2027-01-01), and a cap of
9 would leave the commission above the floor that the pass chose to reach. A player meets these
levels only when nothing else is left to build, so they spoil no decision.

**R6. The factories are rarely the limit. Not applied, for the harness (`P7-06`).** At their
seed demand the two contracts of a week take, per daily active player, 46 hours of an assembler at
level 1 and 55 hours of a refinery at level 1, between a quarter and a third of the week, and all the station
parts and rig kits that a whole station costs take 54 hours of an assembler at level 1. A level of
a factory therefore pays only for a station that delivers the share of players who do not, or that
sells to the hubs. S2 names this risk for the tiers of a progression. Whether it happens depends on
how many players deliver, which the contractors of different sizes in the harness measure. If the
factory levels turn out idle, the lever that keeps D8 is to move part of the upper levels' cost
from raw resources to components.

**R7. Early-game walls. Checked, one question.** The first session is held by
`first-hour.test.ts`. The second rig, the first real goal, takes 231 conductors on the way
(life support and the refinery at level 2, the assembler, the docks at levels 2 and 3, and the
wire of 8 rig kits): eight loads of the common asteroid, one load of a conductor-veined one, or
the proceeds of about one load of ore spent at the Tranquility Relay, so the player has three ways and
no wall. No level costs more than storage can hold when it is due: the largest cost, level 10 of
the assembler, takes 109 m3, which storage at level 7 holds (level 3 before 2026-12-29). The one wall left is the station with
no asteroid in range, which is question Q2. The starting grant of that time, 10,000 credits, bought 24 conductors
and offered no decision, but the review left it: a new account is one click, so a larger grant
would be a faucet that anyone can open again, and the first load of ore sells for several times as much.

**R8. No trip empties or fills a hub. Checked, no change.** The target of the pass holds: one full
freighter moves a spot price by at most 18.1 percent. The review also checked what the target does
not name. The five freighters of a Trade Dock at its highest level (three since 2027-01-01) carry 2,500 units together, 83
percent of the target stock of an advanced component, so one station cannot empty a hub in one
round. Filling a commodity from its seed takes 10 to 120 freighters. The one gap between the hubs at
their seed, water from the Moon to Mars, closes after 11 freighters and pays about 107,000 credits
in all, less than one rig load is worth. After a week in which a contract was not filled, buying
400 rig kits at the Tranquility Relay and delivering them gains about 518,000 credits per daily
active player and raises the Relay's price by 14 percent, which is the buffer the pass describes.
Prices that move step by step with volume are what a comparable game does (S14).

**R9. The hubs fill and stay full. Owner question Q1.** See below.

**R10. Life support is a toll, not a decision. Rejected.** Its level is always the level of the
highest factory, so the player never chooses it (S3). The review keeps it: it is a building of the
GDD, its ten levels are 8 percent of the station's cost and of the queue, and it is the one large
use of water among the building costs, so removing it would leave water with less purpose.

**R11. A rig trip is as long as a whole session. Owner question Q3.** See below.

**R12. The timers match the returns of a casual player. Checked, no change.** A construction
level takes from 2 minutes to 11.4 hours, a rig load keeps a refinery busy for 1.7 hours, and a
batch job lets a player choose how long the factories run, so a player can pick a timer for the
next return (S12). Nothing is lost by a missed return, which is the pillar of offline progress and
the opposite of the punishing timers S12 describes.

### Questions for the owner

Each would change a decision of the owner or of the GDD, so the review changed nothing for them.

- **Q1. Should a hub's stock come back towards its target over time (D21)?** Hub stock moves only
  with trades, so every market that players sell into more than they buy from fills and stays
  full. The five raw markets have room for 175,000 units between their seed and their maximum, and
  one station with five rigs (three since 2027-01-01) mined 126,000 units in a casual week, so a few developed stations
  fill every raw market, their prices fall to about a fifth, and a full hub buys nothing. A player
  who starts later can then sell nothing before the Trade Dock at level 5 opens the contracts.
  This is the failure S4 records for shops that only buy, and S5, S6 and S13 describe the same:
  goods need a drain that recurs. In a comparable game a price recovers because demand adjusts after a sale (S14). The review recommends a slow return to `target_stock` (a half-life of some days), or the
  limited purchases per hour of S4. Either gives a market that renews without touching D8, since
  the hub still pays only for what it takes. It also answers recommendation 4 of the pass (a credit
  sink that renews) from the other side. The harness (`P7-06`) shows how fast the markets fill:
  in its eight-week run, metals, carbon materials, conductors, metal plates and wire spools are
  full within the first weeks and stay full. Its option `--drift-half-life-days` plays the same
  run with a return to `target_stock`, which the game does not have, so the owner can compare:
  with a half-life of 3 days only metals is full for long, for 187 of the 1,344 hours, and polymer
  parts for one. **Answered on 2026-12-22: no.** Hub stock keeps moving only with trades; the upgrades of the
  players and the contracts of the cycler are what takes materials out of the world.
- **Q2. Should the station scan guarantee be on (`map.json`, `station_scan_guarantee`)?** The
  review agrees with recommendation 2 of the pass: about one station in ten that starts in a corner
  has no asteroid in range and cannot pay for a larger scanner, which is the early choice that
  ruins later play of S3, made for the player by chance. One guaranteed asteroid removes it.
  **Answered on 2026-12-22: yes.** The guarantee is on with one asteroid, and new stations no longer
  start near a border (`station_spawn_rules.min_border_distance`).
- **Q3. Should a session of 5 to 15 minutes hold two rig trips (GDD, section 11)?** A trip to the
  nearest common asteroid takes 13.7 minutes and one to the edge of the first scan range 18. The
  targets of the pass count two launches a session (`WEEKLY_LOADS_PER_RIG`), which only a session
  of the full 15 minutes gives. If the owner wants two trips in a session, the lever is the rig's
  `mining_speed_units_per_min`: 90 instead of 60 gives a trip of 10.4 minutes. If one trip a
  session is the intent, the targets should count one launch, and the contract budgets follow.
  The review left the rig as the pass did. **Answered on 2026-12-22: yes, for the first trips.** They are small
  and fast, and the cargo of a rig grows with the docks (`rig_cargo_units`).

## Final balance pass

Roadmap item `P8-08` tuned the reviewed values with the economy harness
(`packages/domain/test/harness/`, `npm run economy:simulate`) and froze the config. It changed two
values, the two contract budgets, and no rule and no schema. This section states what it changed
and why, what it tried and kept, the figures the harness reports before and after, and the
findings that no value can fix, each as a question for the owner.

The pass kept the owner's decisions fixed: credits are for trading and are never a building cost
(D8); a hub's stock moves only with trades, so a hub stops buying at `max_stock` and selling at
zero (D21); contracts are late game behind the Trade Dock (D30); and a contract's reward stays
between 0.5 and 2 times the reference value, with the owner's target band (D27).

Every figure below is from the default bots of the harness, which stand for the players who
deliver most (`packages/domain/test/harness/README.md`). "The main run" is the run of
`economy.test.ts`: eight weeks, 10 daily active players, 14 from the fifth week on. "The long
runs" are four runs of 26 weeks with 10 daily active players and four cycler seeds
(`--seed aldrin-cycler-1`, `s2`, `s3` and `s4`), and a figure of the long runs is their mean.

### What the pass changed

| File             | Value                                  | Before    | After     |
| ---------------- | -------------------------------------- | --------- | --------- |
| `contracts.json` | `station_parts`, `base_budget_credits` | 4,500,000 | 5,000,000 |
| `contracts.json` | `rig_kits`, `base_budget_credits`      | 3,600,000 | 3,100,000 |

**The budgets are split so that both templates pay the same multiple of their reference value.**
With 500 units of each template per daily active player, the bots delivered more station parts
than rig kits (about 6,200 against 5,000 a week in the 26 weeks of the default seed), so the
controller paid less for a station part and more for a rig kit: 0.79 and 0.97 times the reference value over the long runs,
and 1.08 and 1.37 times with 14 daily active players. A rig kit then left 31 percent over the
reference value of its inputs and a station part 11 percent, so rig kits were the better product
for the same factory. The pass moved 500,000 credits from the budget of rig kits to that of
station parts. Both templates now settle at the same multiple, 0.91 and 0.92 times the reference
value with 10 daily active players and 1.18 and 1.19 times with 14, which leaves 28 and 23 percent
over the inputs with 10. The sum of the budgets is unchanged at 8,100,000 credits per daily active
player and week, so the pass adds no credits. A first contract asks for 555 station parts and 430
rig kits per daily active player.

The target is `MAX_SETTLE_MULTIPLE_RATIO` of `packages/domain/test/harness/tuning.test.ts`: over
twelve weeks, with 10 and with 14 daily active players, the mean rewards of the templates, each as
a multiple of its reference value, differ by a factor of at most 1.2 (1.1 until 2026-12-28, see
below). The test also shows that the
budgets of before the pass miss it (a factor of 1.17 and 1.22), that no reward is at a limit of
its range in those runs, and that the rewards settle below the seeds with 10 players and above
them with 14.

Since 2026-12-24 the harness plays the bots of the live game, which deliver fewer units than the
bots the pass was measured with. With them the budgets of the pass missed the target: over twelve
weeks station parts paid 1.62 times their reference value with 10 players and 1.81 with 14, where
their reward stayed at the top of its range for 8 weeks, and rig kits 1.02 and 1.57. The owner
chose on the same day to lower the budgets to what the live bots deliver: 2,300,000 credits for
station parts and 2,700,000 for rig kits, 5,000,000 in sum against 8,100,000. Station parts now pay
0.97 times their reference value with 10 players and 1.25 with 14, rig kits 1.01 and 1.22, and no
reward is at a limit of its range. `tuning.test.ts` holds the target on these budgets and shows
that those of the pass miss it.

Since 2026-12-28 a new player starts with 0 credits instead of 10,000. The bots trade a little
differently and deliver other amounts: station parts pay 1.04 times their reference value with 10
players and 1.42 with 14, rig kits 0.99 and 1.22. The budgets are unchanged. From 8 to 16 players the
factor between the two templates lies between 1.05 and 1.16 (1.02 and 1.21 with the grant), so the
target went from 1.1, which held for the two sampled counts only, to 1.2.

Two targets of `balance.test.ts` moved with the budgets, and a third is at its limit: the
floor of `SEED_DEMAND_SHARE_OF_FACTORY_WEEK` from a tenth to 7 percent, the top of
`RAW_SUPPLY_TO_DEMAND` from 1.5 to 1.6 (rig kits take no water and are now the larger half of the
demand), and the budgets are at the bottom of `WEEKLY_BUDGET_IN_RIG_WEEKS`. The other figures of
this section, the table below and its "Kept" for the sum of the budgets among them, are those of
the pass and its bots, not of the harness as it is now. The multiples are means over the twelve
weeks: with 10 players the rewards end constant at 0.76 times the reference value for station
parts and 0.84 for rig kits, 7 and 13 percent over the inputs of a unit.

### What the pass measured and kept

| Value                                                         | What the harness shows                                                                                                                                                                                                                                                            | Decision                                                                                                                      |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `seed_price_credits` (9,000 and 7,200, the reference values)  | Where a reward settles is the budget divided by what the players deliver, so it moves with the number of daily active players: 0.63 times the reference value with 7, 0.91 with 10 and 1.18 with 14, for the same bots.                                                           | Kept. The seeds lie between the settle points of the main run's two player counts.                                            |
| `base_budget_credits`, the sum (8,100,000)                    | No reward is at a limit of its range with 10 or 14 daily active players. With 7, which is the same as budgets 30 percent lower, a reward is at the bottom of its range in 3 to 10 of 26 weeks.                                                                                    | Kept. A lower sum pushes the rewards to the bottom of the range.                                                              |
| `max_step_permille` (1250)                                    | With 1100 or 1150 the rewards do not settle sooner: a contract is filled on target in 5.5 to 7.5 of 26 weeks against 7.2 to 8.5 with 1250 (long runs, on the budgets of before the pass).                                                                                         | Kept. The reward moves because the weekly supply moves, not because the step is too large.                                    |
| `cycler.edge_margin_permille` (100)                           | The corner contractor needs about 21 minutes to the cycler with a margin of 0, 100, 300 or 450. The centre needs 10.2, 9.4, 7.8 and 7.1 minutes, so a larger margin only widens the gap.                                                                                          | Kept. No margin brings a corner nearer to the path.                                                                           |
| `min_trade_dock_level` (5)                                    | The latecomer, a new station that builds nothing but the way to the gate in three sessions a day, delivers for the first time 7.3 days after it joins.                                                                                                                            | Kept, with question Q10.                                                                                                      |
| `market_guards` (0.2, 0.5, 24 hours)                          | No bot reaches a cap: the bots buy 1,797 units in a whole run. The values are frozen with two targets of `balance.test.ts`: a full freighter trades one line of any commodity, and one player needs two days to buy a seed stock.                                                 | Kept and frozen. Removed on 2026-12-17 with the guards (ADR-0013).                                                            |
| The hub commodities, `defaults` and `min_commission_rate`     | The ratio of sinks to faucets counts the hubs net, and the bots sell to the hubs and do not buy, so no spread, commission or stock moves it (question Q4). A larger `max_stock` only delays the hour at which a market is full.                                                   | Kept. The stocks are not sized to a player count either, since no world has one yet (recommendation 5 of the balancing pass). |
| `mining_speed_units_per_min` of the rig (60)                  | With 100, a rig round trip takes 8.0 to 13.8 minutes instead of 10.8 to 16.0. The small stations then fill their storage sooner with goods no hub buys and stop: the small contractor delivers 9,677 units instead of 19,710 and the latecomer 361 instead of 11,500 (long runs). | Kept, with questions Q3 and Q7.                                                                                               |
| The last level of the mining docks and of the Trade Dock (R5) | Not a harness figure. Moving a rig slot or a freighter to level 10 needs another form of the stat, which is a schema change.                                                                                                                                                      | Kept, as the review left it.                                                                                                  |

The rows on the step and on the edge margin were measured on the budgets of before the pass; the
others on the final values. The hub parameters are unchanged, so deploying this config to a world with trades writes no
`retune` row: every hub stock holds the same units as before and the price history is untouched
(the rule of `P6-12`, tested in `apps/api/src/application/hub/bootstrap-hubs.test.ts`). The new
budgets apply to the contracts of the next week, and an open contract keeps the values it was
created with (`apps/api/src/services/contract-week.test.ts`).

### Results

The main run, before and after the pass:

| Figure                                                             | Before the pass                                                                     | After the pass                        |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------- | ------------------------------------- |
| Budgets per daily active player and week                           | 8,100,000 credits                                                                   | 8,100,000 credits                     |
| Credits the contracts issued per daily active player and week      | 7,681,980 (95 percent of the budgets)                                               | 7,526,194 (93 percent of the budgets) |
| Growth of the money supply per daily active player and week        | 7,888,988 credits                                                                   | 7,737,520 credits                     |
| Ratio of sinks to faucets, hubs net, against `sink_faucet_target`  | 0 in every week, below 400 to 1000                                                  | 0 in every week, below 400 to 1000    |
| Reward of `station_parts` in the last three weeks                  | 7,823, 9,778 and 9,909 credits                                                      | 8,541, 9,272 and 11,590 credits       |
| Reward of `rig_kits` in the last three weeks                       | 7,656, 7,656 and 9,570 credits                                                      | 6,216, 7,770 and 9,712 credits        |
| Weeks a reward spent at a limit of its range                       | 0                                                                                   | 0                                     |
| Credits per unit of the delivering bots, competing                 | 8,381 for 87,996 units                                                              | 8,345 for 86,576 units                |
| Credits per unit of the delivering bots, holding back as a group   | 13,810 for 51,616 units                                                             | 14,004 for 50,888 units               |
| Outbound time to the cycler: centre, middle of an edge, corner     | 9.4, 19.1 and 22.3 minutes                                                          | 9.3, 19.4 and 22.2 minutes            |
| Rig round trip of a medium station, by asteroid template           | 10.8 to 16.0 minutes                                                                | 10.8 to 16.0 minutes                  |
| Markets that fill and stay full, with the hour they are first full | metals 104, carbon materials 165, conductors 189, wire spools 237, metal plates 608 | the same, metal plates at hour 668    |

The long runs, before and after the pass:

| Figure                                                         | Before the pass        | After the pass         |
| -------------------------------------------------------------- | ---------------------- | ---------------------- |
| Mean reward of `station_parts`, in credits and reference value | 7,086 credits, 0.79    | 8,181 credits, 0.91    |
| Mean reward of `rig_kits`, in credits and reference value      | 6,990 credits, 0.97    | 6,606 credits, 0.92    |
| The same with 14 daily active players                          | 1.08 and 1.37          | 1.18 and 1.19          |
| Weeks of 26 in which a contract is filled on target            | 8.5 and 7.2            | 6.8 and 6.5            |
| Weeks of 26 in which a contract is not filled                  | 8.2 and 9.2            | 9.5 and 9.5            |
| Units delivered and credits per unit                           | 288,077 units at 6,860 | 270,463 units at 7,297 |
| Growth of the money supply per daily active player and week    | 7,687,203 credits      | 7,677,225 credits      |
| Outbound time to the cycler, centre and corner                 | 9.4 and 20.8 minutes   | 9.4 and 21.0 minutes   |

Read against the pacing targets of the item:

- **Contracts that all active players together fill in most of a week.** The target time is 142.8
  hours, 85 percent of the week. In the long runs a contract is filled on target in about 7 weeks
  of 26, filled earlier in about 10 and not filled in about 9, and a contract that is not filled
  takes 82 percent of its demand on average in the main run. The reward does not settle inside its
  range (question Q8), so "the fill time at which each template settled" is this spread and not
  one number. The units delivered fall with the new split because the contracts ask for fewer
  units at a higher mean reward; the credits paid are the same.
- **The first weeks are spent on station upgrades, and no target expects a delivery from a new
  player.** The shortest way to the gate takes 7.3 days (question Q10).
- **Sessions of 5 to 15 minutes.** A rig round trip takes 10.8 to 16.5 minutes (8.3 to 14.1 for
  the station with every building at its last level), so only a session of the full 15 minutes
  launches a rig twice (questions Q3 and Q7).
- **A first upgrade and a first sale within the first session.** `first-hour.test.ts` holds both
  on a new world. In a world whose raw markets are full, a new player can sell only water, and
  nothing once the water markets are full, which they are from the 19th and the 24th week of the
  long run with the default seed (question Q1).

### Findings that no value can fix: questions for the owner

Each of these follows from a rule and not from a value, so the pass changed nothing for it. Q1 to
Q3 are the questions of the review above, and the figures here add to them.

- **Q1, again. The hub markets fill and stay full, and then the stations that sell stop.** The
  five markets above are full within the first four weeks and stay full to the end of every run.
  The miner, the refiner and the dumper bring home their last rig load in the second week and the
  hauler in the fourth: from then on their storage is full of goods that no hub buys, and each
  has about 1,000 launches refused with `storage_full` in 26 weeks. A larger `max_stock` moves the
  hour and not the outcome, since nothing takes goods out of a hub but a purchase. With the return
  to `target_stock` that the game does not have (`--drift-half-life-days 3`), only metals is full
  for long, 182 of the 1,344 hours of the main run, and the money supply grows faster, by
  8,562,993 credits per daily active player and week, because the hubs keep paying. The pass added
  no drift, as the owner's question is open.
- **Q3, again. Should a session hold two rig trips?** The value is known:
  `mining_speed_units_per_min` 100 gives round trips of 8.0 to 13.8 minutes. The pass did not set
  it, because in the harness faster rigs make the small stations stop sooner (the table above):
  more ore reaches a station whose surplus no hub buys. It is safe to set once Q1 or Q7 is
  answered.
- **Q4. The ratio of sinks to faucets is 0 and `sink_faucet_target` asks for 400 to 1000.** The
  ratio counts the hubs net, and in every week the hubs pay out more than they take in, so the
  sinks are zero. Gross, the commission and the purchases are 0 to 12 thousandths of the faucets.
  No spread, commission or stock changes that: credits leave the players only when they buy at a
  hub, a hub sells only its seed and what players sold it, and nothing a station builds costs
  credits. A good that only hubs sell (`hub_buys` false) runs out, since its stock never comes
  back. Should the target be dropped, or should the game get a sink that renews, which needs a
  rule (recommendation 4 of the balancing pass)? One part of the figure is the harness and not the
  game: no bot buys inputs, although a full hub sells metals for a fifth of their reference value
  and the contractors' factories stand idle half of the time. A contractor bot that buys at a
  full hub would show how much of the ratio, and of Q1, rational buyers recover. That is a change
  of the harness (`P7-06`), not of a value. **Answered on 2026-12-22: the target is dropped.** Credits
  are only for trading with the hubs.
- **Q5. The money supply grows by about 7.7 million credits per daily active player and week.**
  That is the contract budgets, of which the contracts issue 93 percent. The sum of the budgets
  cannot go down without a rule change: a reward is tied to the reference value by the owner's
  range, so budgets 30 percent lower put the rewards at 0.63 times the reference value and at the
  bottom of the range in 3 to 10 weeks of 26, below the inputs of a unit. Is this growth accepted,
  given that prices follow stocks and not the money supply?
- **Q6. Contractors that hold back as a group are paid more per unit.** (Measured with the
  harness's former bots; the live bots it plays since 2026-12-24 have no such policy.) In the main run the group
  gets 14,004 credits per unit against 8,345 when the bots compete, for 41 percent fewer units and
  about the same credits. Over the 26 weeks of the default seed it is 15,492 against 7,045, with
  both rewards at the top of their range in 22 weeks. The rule itself does this: a contract that is not filled pays more
  the week after, and the budget buys fewer units at a higher reward. A smaller step only delays
  it (the reward reaches the top in the fifth week with 1250 and would in the ninth with 1100).
  It takes every deliverer acting together. Is that accepted, or should the rule change, for
  example a budget that shrinks with a contract left unfilled? **Answered on 2026-12-22: accepted.** The rule
  stays.
- **Q7. A station whose storage is full of goods that no hub buys cannot empty it.** A launch is
  refused and a factory is blocked while the station is over capacity, a full hub refuses the
  sale, and the game has no way to discard goods. In the harness this stops the four selling bots
  for good (Q1). In the long runs the small contractor delivers for the last time between the
  10th and the 22nd week, depending on the seed, and the latecomer stops in the fifth week in one
  run of four. Should a station be able to discard goods? **Answered on 2026-12-22: yes.** The
  storage panel discards goods for nothing (`POST /v1/station/inventory/discard`). The bots of the
  harness do not discard yet, so the figures of this document are those without it.
- **Q8. The reward does not settle inside its price range.** The supply of a week moves by more
  than the target band is wide: the cycler's path changes, and a contractor that waits for the
  closest approach delivers nothing in some weeks and two weeks of production in the next. The
  step is not the cause (the table above). The band is the owner's decision: with
  `target_fill_permille` 700 in place of 850, which the pass measured and did not set, a contract
  is filled on target in 9.8 to 12 weeks of 26 instead of 6.5 to 6.8. **Answered on 2026-12-22: 700.**
- **Q9. A corner station's trip to the cycler takes 2.2 to 2.4 times as long as the centre's.**
  It is geometry: the centre is near every path between opposite sides and a corner is not, and
  the edge margin does not help (the table above). A faster freighter shortens both trips and
  keeps the ratio. The corner contractor is paid the same reward per unit and delivers 8 percent
  fewer units than its twin at the centre in the long runs. The owner accepted the difference in
  freighter time when the cycler was designed (roadmap section 4); is it still accepted at this
  size? **Answered on 2026-12-22: no station should start in a corner.** A new station now stands
  at least 1000 units from every side (`station_spawn_rules.min_border_distance`). In a long run
  with the corner contractor moved to that corner, (1000, 1000), its mean trip to the cycler takes
  17.6 minutes against 9.0 at the centre, 1.9 times as long, where the corner of the map takes 20.1
  against 9.3. The harness still plays its edge and corner contractors 150 units from the sides,
  the worst case of a station placed before the change, because the contract budgets were tuned
  with them there.
- **Q10. Is a week to the gate late enough?** The latecomer delivers 7.3 days after it joins, with
  one rig, a refinery at level 2 and an assembler at level 2. The gate is level 5 because that is
  the first level of the Trade Dock that costs station parts. Levels 6 and 7 cost about 17 more
  station parts and about an hour and a half of building, so a higher gate adds little time. Making contracts
  later needs a steeper cost of the Trade Dock, which the pass did not judge without the owner's
  view of how many weeks "late game" means. **Answered on 2026-12-22: yes, about a week is kept.**

## Owner decisions of 2026-12-22

The owner answered most of the questions above. Each answer is noted under its question. These are the
ones that changed a value, and what the harness measures with them.

- **The first trips are small and fast (Q3).** A rig carries `rig_cargo_units` of the mining docks:
  150 units at level 1 and 100 more per level (600 at every level before). The first trip to the
  nearest common asteroid takes 6.2 minutes (13.7 before), and one to the edge of the first scan range
  about 10.5 (18 before). The refinery stands after 9.6 minutes (17.1) and the Trade Dock after 15.0
  (19.6). A station with every building at its last level carries more per trip and flies longer:
  11.4 to 16.5 minutes (8.3 to 14.1). The kit holds 45 conductors instead of 25, because the small
  first load brings too few for the refinery. Steps of 75 and 100 units per level were compared in the
  harness: 75 moved the contract rewards least, and 100 brings a new player to a first delivery
  sooner.
- **The target of a contract is 70 percent of the week (Q8)**, `target_fill_permille` 700 instead of 850.
- **Credits are only for trading with the hubs (Q4).** `sink_faucet_target` is removed from the file,
  because nothing has to drain the credits that contracts pay. The harness still reports the ratio of
  sinks to faucets, and the schema still accepts a target.

The long runs of the harness (26 weeks, four seeds, 10 players) with the old and the new files:

| Figure                                                                   | Before            | After             |
| ------------------------------------------------------------------------ | ----------------- | ----------------- |
| Mean reward of `station_parts` and `rig_kits`, times the reference value | 0.91 and 0.92     | 0.88 and 0.85     |
| The same with 14 daily active players                                    | 1.18 and 1.19     | 1.15 and 1.14     |
| Weeks of 26 in which a contract is filled on target                      | 6.8 and 6.5       | 12.0 and 10.8     |
| Weeks of 26 in which a contract is not filled                            | 9.5 and 9.5       | 6.5 and 7.5       |
| Units delivered and credits per unit                                     | 270,463 at 7,297  | 292,546 at 6,938  |
| Growth of the money supply per daily active player and week              | 7,677,225 credits | 7,886,632 credits |
| Latecomer: days from joining to the contract gate (Trade Dock level 5)   | 3.5               | 5.3               |
| Latecomer: days from joining to its first delivery                       | 7.0 to 7.3        | 11.0              |

The last two rows are the price of small first loads for a player who acts only at the start and at
the end of each session, as the bots do: a trip carries less, and such a player launches no more of
them. A player who launches again as soon as a rig is home loses less. The first delivery now comes
after about a week and a half, later than the week that Q10 kept. If that is too late, the lever is
`base` or `per_level_add` of `rig_cargo_units`.

The growth of the money supply (Q5) is not decided. The full storage (Q7), the stations near a border
(Q2 and Q9) and their values are decided apart from these.

## Owner decision of 2026-12-28: one-trip asteroids

A new asteroid holds 500 to 1,050 units instead of 8,000 to 12,000, so a rig of docks at their last
level empties it in one trip. An asteroid that already exists keeps the units it has.

The replenishment was played with its own code (`planAsteroidBeltTopUp`) for three weeks with 50
stations at random docks and scanner levels that launch every rig four times a day:

| Figure                                               | Before | After |
| ---------------------------------------------------- | ------ | ----- |
| Asteroids emptied, and replaced, a day               | 45     | 450   |
| Launches that found no asteroid in range             | 0%     | 0%    |
| Asteroids in scan range, mean                        | 25     | 23    |
| Mean load, share of the rig's cargo                  | 98%    | 69%   |
| The same with every station at level 10              | 96%    | 63%   |
| Units mined per hour of rig time, stations at random | 2,900  | 1,930 |

A belt with 50 or 100 active stations keeps up, so `target_non_depleted_asteroids` stays at 200: 400
or 600 change the load by at most a point. A belt with few active stations does not: a station
empties its own scan range, and the replacements land anywhere on the map, so it is left with the
asteroids of the station scan guarantee. With `min_asteroids` 1, the value until then, a station
alone on the map in the same play finds no asteroid for about 10 percent of its launches at level 3, 40 percent at
level 5 and 80 percent at level 10 (0 percent before). The owner therefore raised `min_asteroids` to 5 the same day, one for
each rig of docks at level 10: the station then always finds one. On 2026-12-30 the owner kept the
five for the creation of a station only (`min_asteroids_at_creation`) and set `min_asteroids` back to
1, so a station that empties its range has to look farther, with a better scanner.

What changes is the load: only `icy_rare` fills a rig of
docks at level 10, and docks above level 6 (650 units) carry more only from `metal_rich` and
`icy_rare`.

In the economy harness (12 weeks), whose bots do not share asteroids, the bots fly about a third
more trips and deliver 8 to 9 percent fewer units, and the contract budgets stay on target:

| Figure                                      | 10 players: before | after  | 14 players: before | after  |
| ------------------------------------------- | ------------------ | ------ | ------------------ | ------ |
| Mean reward of `station_parts`, credits     | 9,367              | 10,037 | 12,741             | 12,231 |
| Mean reward of `rig_kits`, credits          | 7,114              | 7,594  | 8,756              | 9,734  |
| Units delivered                             | 73,426             | 67,550 | 75,926             | 69,414 |
| Money supply growth per player and week (M) | 4.77               | 4.69   | 4.54               | 4.40   |

## Owner decision of 2026-12-29: smaller storage

Storage at level 1 was never a constraint: its 60 m3 held 43 loads of the first rig. It now holds 10
m3, 7 loads. Level 2 adds 6 m3, and each level after it adds 6 m3 more than the level below it added
(40 m3 more per level before):

| Level  | 1   | 2   | 3   | 4   | 5   | 6   | 7   | 8   | 9   | 10  | 11  | 12  |
| ------ | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Before | 60  | 100 | 140 | 180 | 220 | 260 | 300 | 340 | 380 | 420 | 460 | 500 |
| After  | 10  | 16  | 28  | 46  | 70  | 100 | 136 | 178 | 226 | 280 | 340 | 406 |

The starting kit takes 2.9 m3 and the starter pack as much again. The steps grow
because the costs of the upgrades grow by about 1.6 per level: with 10 m3 more per level, storage at
its last level (120 m3) barely holds level 10 of the assembler (109 m3). For a few hours the capacity
grew by 1.4 per level instead (14 m3 at level 2, 38.4 at level 5, 405 at level 12); the
owner then chose the start 10, 16, 28.

A station that holds more than its new capacity loses nothing. As with any station over capacity, no
rig leaves and no factory cycle starts until the player uses, sells or discards enough.

The bots of the live game filled the smaller storage with goods they could not use and stopped. They
now raise storage before a level whose cost would fill it, and throw away what they neither need nor
can sell. In runs of 12 weeks of the harness, before with the bots of then and after with those of now:

| Figure                                                                               | Before        | After         |
| ------------------------------------------------------------------------------------ | ------------- | ------------- |
| Mean reward of `station_parts` and `rig_kits`, times the reference value, 10 players | 1.04 and 1.00 | 1.01 and 0.99 |
| Growth of the money supply per daily active player and week                          | 4,690,861     | 4,670,665     |
| Launches refused with `storage_full`                                                 | 0             | 1             |

With 14 players the rewards are 1.27 and 1.19 times the reference value. The contract budgets are
unchanged.

## Owner decisions of 2026-12-30: upgrade prerequisites, and contracts at level 5

Contracts opened at Trade Dock level 4 for a few hours. The owner restored level 5, the first level
that costs station parts.

The owner also asked that upgrades require levels of other buildings, which until then only the
factories did, through life support. The values of `upgrade_prereqs` in `buildings.json` are a first
proposal:

| Building         | From level | Requires              | Why                                         |
| ---------------- | ---------- | --------------------- | ------------------------------------------- |
| `fusion_reactor` | 3          | `radiators` 2         | A larger reactor makes more heat.           |
| `fusion_reactor` | 6          | `radiators` 4         |                                             |
| `life_support`   | 3          | `fusion_reactor` 2    | The factories that it allows draw power.    |
| `life_support`   | 6          | `fusion_reactor` 4    |                                             |
| `scanner_survey` | 3          | `fusion_reactor` 2    | A longer range takes power.                 |
| `scanner_survey` | 5          | `fusion_reactor` 3    |                                             |
| `refinery`       | 4          | `storage` 3           | Faster cycles need room for their goods.    |
| `assembler`      | 3          | `storage` 3           |                                             |
| `assembler`      | 5          | `refinery` 4          | It works on what the refinery makes.        |
| `mining_docks`   | 3          | `scanner_survey` 2    | A second rig needs more asteroids in range. |
| `mining_docks`   | 5          | `storage` 4           | More rigs bring home larger loads.          |
| `mining_docks`   | 7          | `scanner_survey` 4    |                                             |
| `trade_dock`     | 3          | `storage` 2           | More freighters need goods in store.        |
| `trade_dock`     | 4          | `station_thrusters` 1 | Contracts lie behind the thrusters.         |
| `trade_dock`     | 5          | `storage` 3           |                                             |

Storage and the radiators require nothing, so a station that is full or too hot can always help
itself. No upgrade to level 2 requires anything, so the first session is unchanged. A building
that is above its requirement when the rule arrives keeps its level: only its next upgrade waits. An upgrade that
already waits in a queue still starts.

## Owner decision of 2027-01-01: at most three ships of each kind

The owner found three freighters at Trade Dock level 5 too many, and limited a station to three
mining rigs and three freighters. Before, both counts grew by one every two levels, up to five.

| Ships       | Building       | 1 ship       | 2 ships      | 3 ships       |
| ----------- | -------------- | ------------ | ------------ | ------------- |
| Mining rigs | `mining_docks` | level 1 to 2 | level 3 to 6 | level 7 to 10 |
| Freighters  | `trade_dock`   | level 1 to 4 | level 5 to 8 | level 9 to 10 |

The cargo of a rig and of a freighter is unchanged. The rig kits of the mining docks follow the
slots: 8 at level 3 and 16 at level 7, so 24 in all instead of 120. A ship that is away when the
limit falls finishes its trip, and the next one leaves once the station is below its limit.

Measured with the economy harness over 12 weeks (before, then after):

| Daily active players | Units delivered to contracts | Contract rewards, million credits |
| -------------------- | ---------------------------- | --------------------------------- |
| 10                   | 74,264 to 68,343             | 563.5 to 549.6                    |
| 14                   | 76,762 to 74,310             | 758.0 to 724.3                    |

The bots play short sessions, so these runs say little about a player who is online for hours.

## Owner decision of 2027-01-01: one contract a week, and reputation

The owner asked for a single contract each week instead of one of Mars and one of the Moon, and for a
reputation with each of them that counts on the leaderboard
([ADR-0022](../docs/adr/0022-one-contract-a-week-and-reputation.md)). The templates now take turns. To
keep what the contracts pay over two weeks, both budgets doubled: 2,300,000 to 4,600,000 for station
parts and 2,700,000 to 5,400,000 for rig kits. The owner set that the reputation and the score match the payout: one point per
credit, and one score per point. The bonus and the turns are defaults that the owner has not confirmed.

Measured with the economy harness over 12 weeks, with at most three ships of each kind: the mean
reward as a multiple of the reference value, and what the contracts paid per week.

| Daily active players | Station parts | Rig kits | Million credits a week |
| -------------------- | ------------- | -------- | ---------------------- |
| 10                   | 1.04          | 1.12     | 44.7                   |
| 14                   | 1.21          | 1.28     | 58.1                   |

With two contracts a week the same runs gave 1.11 and 1.10, then 1.24 and 1.34, and paid 45.8 and 60.4
million credits a week.

## Notes

- The values are the first iteration of roadmap item `P7-12`, reviewed by `P7-13`, then tuned and
  frozen by `P8-08` ("Final balance pass"). Times are in seconds, masses in kilograms, volumes in cubic meters, power in kW, and
  heat in abstract heat-units per second.
- The world bootstrap creates the hub state from `hubs.json`, and the trade routes of the API
  trade against it (roadmap `P6-05`). A change of a commodity's parameters reaches the prices
  when the next world bootstrap stores it (a `retune`), not when the API restarts.
- Adding a field: add it to the file's schema in `packages/game-config/src/schemas/`, describe it
  here, and run `npm run config:validate`. Adding a file: also register it in
  `packages/game-config/src/files.ts`. Adding a reference rule, a check across files or sections:
  write it in the module of `packages/game-config/src/rules/` for its subject, and add it to
  `REFERENCE_RULES` in `packages/game-config/src/references.ts`.

## Icon generation

Per-icon visual text is stored in each config entry as `icon_visual_description`.
Each asset family config also defines:

- `icon_master_prompt`: family-level master prompt
- `icon_output_background`: family-level output background mode (`transparent` or `opaque`)

The batch generator reads these fields directly from each config file. The master prompts (and
the `master_prompt` of `game_assets.json`) are the cel-shaded paragraph template of "How to write
prompts" below, with the family's angle, framing and background sentence filled in and a
`{subject}` slot where the generator puts the entry's description (`icon_visual_description` or
`asset_visual_description`). Write a description as a subject phrase that fits after "showing",
such as `a stack of four thick steel plates, slightly fanned out`, with no style words: the
template carries the style. A master prompt without `{subject}` gets the description appended
after `Asset focus:` (the page backgrounds still work that way).

```bash
npm run assets:generate -- --dry-run
```

Default provider: `comfyui`.

The four images of `bld_station_thrusters` are drawn by a script, not generated: they stand in until an art run
makes them (`npm run assets:generate -- --only bld_station_thrusters`). Run `npm run assets:measure` after it.

An icon whose PNG is missing does not break the web client: the station canvas draws a plain tile
in its place, and an `<img>` of the build list falls back to the family's fallback icon
(`iconFallbackPaths` in `apps/web/src/features/station/iconPaths.ts`). This is the case of
`bld_trade_dock` (roadmap `P6-07`): its entry is in `buildings.json`, its PNG is not generated yet,
and the dry run above lists it as the one file to generate. It is also the case of the hub icons
`hub_mars` and `hub_moon` of `game_assets.json` (roadmap `P7-09`) and of the cycler icon
`aldrin_cycler` (roadmap `P7-11`): until they are generated, the map draws each hub as a disk in its
operator's colour and the cycler as an amber disk, and `npm run assets:generate:game:dry-run` lists
them.

Generate all icon PNGs (31 files) with ComfyUI and the recommended model (see "Image models"
below):

```powershell
$env:COMFYUI_CHECKPOINT="flux3-image-klein-bf16-bfl.safetensors"
npm run assets:generate
```

Generate with OpenAI provider:

```powershell
$env:OPENAI_API_KEY="your_key_here"
npm run assets:generate -- --provider openai
```

Defaults:

- output folder: `apps/web/public/assets/icons`
- category folders: `ressources`, `buildings`, `blueprints`, `asteroids`
- size: `1024x1024`
- provider: `comfyui`
- ComfyUI URL: `http://127.0.0.1:8188`

Useful options:

```bash
npm run assets:generate -- --only res_water,bld_refinery
npm run assets:generate -- --limit 5
npm run assets:generate -- --size 1536x1536
npm run assets:generate -- --out-dir gameconfig/generated/icons
npm run assets:generate -- --rebuild-all
npm run assets:generate -- --provider openai --model gpt-image-1 --background transparent
npm run assets:generate -- --only bld_trade_dock --comfy-style-ref apps/web/public/assets/icons/buildings/bld_refinery.png --comfy-style-strength 0.6
```

### Image models

The generator picks a ComfyUI workflow from the model file name given in `COMFYUI_CHECKPOINT` or
`--comfy-checkpoint` (`--comfy-workflow` forces one). The workflow graphs are in
`scripts/image-providers/comfyui-workflows/`, one per model family, and each comes with its own
steps, cfg, sampler and scheduler (`--comfy-steps` and the other `--comfy-*` options override
them):

| Workflow                                                      | Model files (in ComfyUI `models/`)                                                                                                                                                                              | Defaults                                                                 | Use                                                                                               |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| `krea2-turbo` (file name starts with `krea2`)                 | `diffusion_models/krea2_turbo_fp8_scaled.safetensors`, `text_encoders/qwen3vl_4b_fp8_scaled.safetensors`, `vae/qwen_image_vae.safetensors`                                                                      | 8 steps, cfg 1, euler, simple                                            | Second choice: more playful cartoon shapes, less consistent; the only one with a style reference  |
| `krea2-style-reference` (the same, with `--comfy-style-ref`)  | the three above and `loras/krea2_style_reference.safetensors`                                                                                                                                                   | 8 steps, cfg 1, euler, simple, LoRA strength 1                           | A new asset that must match art that already exists                                               |
| `flux3-klein` (file name starts with `flux3-image-klein`)     | `diffusion_models/flux3-image-klein-bf16-bfl.safetensors` (`model.safetensors` of `black-forest-labs/flux-3-image-klein`), `vae/flux3-klein-ae.safetensors` (its `ae.safetensors`), and the Krea 2 text encoder | 15 steps, cfg 1, er_sde, simple                                          | Default (chosen by the owner, December 2026), with the cel-shaded cartoon prompt wording below    |
| `minimax-h3-image` (file name starts with `minimax_h3_image`) | `diffusion_models/minimax_h3_image_pruned_nvfp4.safetensors`, `text_encoders/qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors`, `vae/minimax_h3_image_vae_fp16.safetensors` (`Comfy-Org/MiniMax-H3-Image`)          | 6 steps, cfg 1, euler, simple; renders at twice the size and scales down | Best item and building icons: bold, painted, readable at small size. Weaker on the hub and cycler |
| `qwen-image-2.1` (file name starts with `qwen_image_2.1`)     | `diffusion_models/qwen_image_2.1_turbo_int8_convrot.safetensors`, `text_encoders/qwen3vl_8b_w4a8.safetensors`, `vae/qwen_image_2.1_vae_bf16.safetensors` (`Comfy-Org/Qwen-Image-2.1`)                           | 8 fixed sigmas, cfg 1, euler                                             | Fastest (3 s); clean but plainer, smaller subjects                                                |
| `ming-image` (file name starts with `ming_image`)             | `diffusion_models/ming_image_0.2_design_int8_convrot.safetensors`, `text_encoders/ming_image_0.2_ling_mini_2.0_w4a8.safetensors`, `vae/ming_image_vae_bf16.safetensors`                                         | 12 steps, cfg 1, euler, simple                                           | Images with text or UI layouts                                                                    |
| `checkpoint` (any other name)                                 | one all-in-one checkpoint in `checkpoints/`, such as `sd3.5_large_fp8_scaled.safetensors`                                                                                                                       | 28 steps, cfg 4.5 (7 for icons), euler, normal                           | Older SDXL and SD3.5 checkpoints                                                                  |

All files except FLUX 3 Klein come from the Comfy-Org repackages on Hugging Face
(`Comfy-Org/Krea-2`, `Comfy-Org/Ming-Image`, `Comfy-Org/BiRefNet-v2`, `Comfy-Org/MiniMax-H3-Image`,
`Comfy-Org/Qwen-Image-2.1`), in the folder their path
names. FLUX 3 Klein is gated: accept its license on Hugging Face first, then download the two
files named in the table and rename them as shown. ComfyUI 0.49 or
later is needed for Krea 2 and Ming-Image.

How to write prompts for these models:

- FLUX 3 Klein draws realistic materials unless the prompt asks for a cartoon look. Write each
  prompt as one descriptive paragraph, not a tag list, and use the cel-shaded wording that the
  owner chose: "The image is a cartoon game asset illustration in a cheerful stylized mobile-game
  art style, showing <subject, its angle and how much of the frame it fills>. It is drawn with
  bold, clean dark outlines around every shape, simplified chunky forms with slightly exaggerated
  proportions, and flat cel-shaded colours: each surface has one base colour, one shadow tone and
  one crisp highlight. There are no photographic textures, no scratches, no fine surface detail
  and no realistic reflections. <background>. The look is friendly, bright and instantly readable
  as a small game icon."
- Do not call buildings or scene pieces an "icon" in the subject: several models then draw an
  app-icon tile with rounded corners. Say "no people" for stations and ships and "no planet" for
  space scenes.

- The `krea2` and `ming-image` workflows run at cfg 1 and do not use a negative prompt, so the
  negative prompts of the scripts only apply to the `checkpoint` workflow. Write every constraint
  in the positive prompt instead (`plain deep navy background`, `no planet, no ground, no text`):
  Krea 2 follows them closely, where SD3.5 ignored most of them.
- `--comfy-style-ref <image>` copies the look of an existing image (palette, rendering, level of
  detail) onto the new subject. Strength 1 follows the reference closely, down to its shapes;
  0.6 keeps its palette and rendering and lets the prompt decide the shape, which suits a new
  building next to the existing ones. Use one reference per family, so the family stays
  coherent.
- An asset whose `output_background` (or family `icon_output_background`) is `transparent`
  gets a background removal pass in ComfyUI (BiRefNet v2,
  `background_removal/birefnet_v2_dis5k_bf16.safetensors`, `--comfy-bg-removal` to change it
  or `none` to skip it), and its PNG is saved with an alpha channel.

Measured on the owner's PC (RTX 5080 16 GB, 64 GB RAM), 1024x1024, model already loaded: Krea 2
Turbo 13 to 18 s per image (18 to 48 s with a style reference), Ming-Image 0.2 Design 6 s, FLUX 3 Image
Klein 7 s, MiniMax H3-Image 8 to 11 s, Qwen-Image 2.1 Turbo 3 s,
SD3.5 Large fp8 39 to 48 s. Krea 2 gives the bolder silhouettes that read best at icon size, and it
is the only one of the two with a style reference; Ming-Image renders more detail and follows
lighting instructions more literally. Both follow the background and "no planet, no ground"
constraints that SD3.5 ignored.
Beltwork has a store, so its art needs a license that allows commercial use. The non-commercial
licenses of MiniMax H3-Image and Qwen-Image 2.1 do not. FLUX 3 Klein is released under the FLUX Kommunity License (free under a revenue threshold, see
the license). Krea 2 is released under the Krea 2 Community License: Krea claims no rights on the images it
generates, but read the license before using a new image.

## Generation record

The chosen model since December 2026 is FLUX 3 Image Klein with cel-shaded cartoon prompts (see
"Image models"). Last full icon
batch was generated with:

- provider: `comfyui`
- checkpoint: `zavychromaxl_v80.safetensors`
- comfyui endpoint used: `http://192.168.1.224:8188`

Command used:

```bash
npm run assets:generate -- --provider comfyui --comfy-url http://192.168.1.224:8188 --comfy-checkpoint zavychromaxl_v80.safetensors
```
