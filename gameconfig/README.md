# Beltwork Game Config

This folder holds the content data of Beltwork: resources, buildings, blueprints, asteroids, the
map, the trading hubs, the delivery contracts, the starting kit of a station, and the prompts of
the generated images.

Purpose:

- centralize content definitions;
- make balancing tunable without rewriting logic;
- be the reference for every content value. There is no separate content document (roadmap
  decision D33).

The values are working numbers. A balancing pass decides their first real iteration, and a second
review checks it against published game design resources (roadmap items `P7-12` and `P7-13`).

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
   every `stat_increase_costs[].stat` a stat of its building's own `level_scaling`, and the
   contract values of `contracts.json`).
2. Cross-file references, once every schema passes:
   - starting inventory, build costs, extra level costs, stat increase costs, upkeep, blueprint
     inputs and outputs,
     and asteroid compositions name resources from `resources.json`;
   - startup buildings name buildings from `buildings.json`, at a level each can reach, and meet
     the prerequisites of each other at their levels;
   - building prerequisites name another building, at a level it can reach, without cycles;
   - blueprints run in a building from `buildings.json`, at a level it can reach, and that
     building has the `global_rules.speed_scaling_stat` stat;
   - stat names in `asteroids.json` (`rig_slot_stat`, `mining_rate_stat`, `scan_range_stat`),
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
     level 1 when its scale per level is below 1). With the current config that is 79 393 W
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
   - the issuing hubs of `contracts.json` are hubs of `hubs.json`, and every template names a
     resource with the tag `advanced_component`;
   - every contract template has a price range that holds a whole number of credits, and its
     `seed_price_credits` lies in it;
   - the smallest budget of every template buys enough units at its highest price for a whole
     demand to lie in the target band;
   - `min_trade_dock_level` is a level the Trade Dock can reach;
   - the Trade Dock freighter is faster than the fastest cycler that the map and the edge margin
     allow, so a freighter always meets the cycler;
   - icon ids and generated asset ids are unique across all files, and so are asset output paths.

"Used by" below names what reads a field today. "Descriptive" means the field is validated and
typed but no code reads it yet (see the roadmap for when each part is simulated).

## Files

### `resources.json`: item and resource catalog

- `resources[]`: `id`, `name`, `icon`, `icon_visual_description`, `tags` (`raw`, `component`,
  `advanced_component`), `base_mass_kg`, `base_volume_m3` (the room one unit takes in storage, a
  whole number of cubic centimetres written in m3, such as `0.007` for 7 000 cm3; the constraint
  pass, roadmap item `P4-08`, set them at 7 to 40 litres a unit, see "Pacing targets of the station
  constraints" below),
  `base_value_credits` (reference value of one unit, in whole credits, at least 100 so that the
  cheapest unit is worth about 100 credits and the rounding of the price of a trade line, at most
  one credit, is at most one percent of the reference value of one unit; the base prices of
  `hubs.json` are set around it, and so are contract rewards). Used by: journal text (`name`), the catalog route `GET /v1/catalog` (`id`,
  `name`, `icon`, `tags`, which the web client shows), the storage rules of the domain
  (`base_volume_m3`, see "Power, heat, water and storage" below), and the creation of a contract
  week (`base_value_credits`, the reference value that bounds a template's reward, see
  `contracts.json` below), and the net worth leaderboard (`base_value_credits`, the value of a unit
  in the inventory, on a freighter or in a building's construction cost,
  [ADR-0012](../docs/adr/0012-net-worth-leaderboard.md)). The rest is descriptive: mass is
  not a storage constraint. Volume is the only capacity metric
  ([ADR-0007](../docs/adr/0007-station-constraints.md), section 8), so the file has no
  `inventory_model` block any more.
- `icon_master_prompt`, `icon_output_background`: icon generation (see below).

### `buildings.json`: station building definitions and scaling

- `defaults`: default max level and upgrade multipliers. Descriptive. The multipliers are at
  least 1.
- `station_constraints`: the station-wide constraint rules of
  [ADR-0007](../docs/adr/0007-station-constraints.md). Each `_stat` key names a building
  `level_scaling` stat, so no building id is written in code. `storage_capacity_stat` (`inventory_capacity_m3`)
  names the stat that gives a station its storage capacity, in m3. `power_generation_stat`
  (`power_generation_kw`) names the stat that a generator gives while it is supplied with what it
  consumes, in kW. `launch_power_check` (a boolean, working value true, which the balancing pass
  `P7-12` decides, D34) turns on the power check on a mining launch: while it is true, a launch is
  refused with `insufficient_power` when the station generates less than its buildings other than
  the factories draw with the new rig away. `heat_dissipation_stat` (`heat_dissipation_hps`)
  names the stat that removes a station's heat, in heat units per second. `efficiency_floor`
  (working value 0.25, a whole number of thousandths above 0 and at most 1) is the lowest speed
  at which a factory runs, however short of power or hot the station is, and the speed of every
  factory while life support is dry. `factory_gate_stat` (`max_factory_level_gate`) names the stat
  that caps the level of a station's factories: the building that scales it is life support, and
  no factory may be upgraded above that stat at the level of life support, rounded down (1 plus 1
  per level, so a factory may reach the level of life support). Used by the storage, power and
  heat rules of the domain and by the upgrade command.
- `buildings[]`:
  - identity: `id`, `name`, `icon`, `icon_visual_description`, `description`, `enabled`;
  - construction: `max_level`, `unlock_prereqs` (`buildings_required` as
    `"<building_id>:<level>"`; there is no station level, decision D5), `base_build_cost`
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
    unchanged. Today every building needs 2 `station_parts` at level 5 (storage at level 6),
    growing by 1.5 per level, so a growing station needs the assembler's advanced product or the
    hubs. These are working values for the balancing pass (`P7-12`). An API test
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
    level below. Today the mining docks pay 4 `rig_kits` at level 3, the first level that adds a
    rig slot (`max_active_rigs`), growing by 1.5 per slot, so 6, 9 and 14 at levels 5, 7 and 9;
    the assembler makes `rig_kits` from level 1. These are working values for `P7-12`, and the
    same API test covers them. The domain computes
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
    on every building, `active_hps_scale_per_level` on the factories, the rig dock and the
    generator, and `active_hps` on the rig dock and the generator only. Used by the heat rules of
    the domain, as "Power, heat, water and storage" below lists;
  - `operational_rules`: optional `consumes_per_sec` (resources a built building burns per second,
    each a whole number of thousandths, used by the water burn of the domain), `dry_power_kw` (the
    generation of a generator while it has nothing to burn, the D17 baseline, used by the power
    rules), `rig` (mining rig cargo and speeds, used by mining) and `freighter` (the Trade Dock's
    freighter: `cargo_units`, a whole number of at least 1 that each leg of a trip carries at
    most, and `move_speed_units_per_min`, above zero; exactly one building has it, roadmap
    `P6-07`);
  - `level_scaling[]`: one stat per entry, `stat`, `base`, optional `semantics`, and one growth
    form: `per_level_multiplier`, `per_level_add`, or `per_level_add_every_n_levels` with
    `add_value`. The stepped form counts discrete things, so its `base` is a whole number of zero
    or more and its `add_value` a whole number of one or more. Used by: mining rig slots (the
    stat named by `asteroids.json` `mining_rules.rig_slot_stat`, which must use the stepped form)
    and the mining rate of the docks (the stat named by `mining_rules.mining_rate_stat`,
    `mining_rate_multiplier`, in any form), and the scan range (the stat named by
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

### `asteroids.json`: asteroid templates and mining balancing inputs

- `mining_rules`: the two docks stats that mining reads by name, both used by mining and both
  required on the `mining_docks` building (the API refuses to start otherwise): `rig_slot_stat`
  (the rigs a station can have out at once) and `mining_rate_stat` (the multiplier of the rig's
  mining speed at the docks' level, which must be finite and above 0 at every level of the docks).
- `asteroid_templates[]`: `id`, `name`, `icon`, `icon_visual_description`, `spawn_weight` and
  `depletion_units` (used by the belt top-up, `asteroid_spawn_rules` of `map.json`), `yield_multiplier`
  (multiplies the mining rate of a rig at an asteroid of the template, and is shown on scanned
  asteroids), `composition` (resource id to fraction, sums to 1, used to split a haul into
  resources).
- The mining rate (roadmap item `P5-02`): a rig launched at an asteroid mines
  `mining_speed_units_per_min` (the docks' `operational_rules.rig`) times the docks'
  `mining_rate_stat` at their level, rounded to the millionth, times the template's
  `yield_multiplier` units per minute, rounded to the millionth again. The launch fixes the rate on the operation. It sets how long the rig
  mines its haul, not the haul, which is `min(cargo_units, units left on the asteroid)`
  ([ADR-0010](../docs/adr/0010-mining-reservation.md)). With the values of this file and of
  `buildings.json`, a 600 unit haul takes 10 minutes at a common chondrite from docks at level 1,
  and 3 minutes 33 seconds at an icy rare body from docks at level 10 (169.407676 units per
  minute).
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
  station where no asteroid spawns). Nothing guarantees one while
  `map.json` `asteroid_spawn_rules.station_scan_guarantee` is off. The values are working values
  for the balancing pass (`P7-12`).
- `icon_master_prompt`, `icon_output_background`: icon generation.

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
  position that still keeps `min_hub_distance` and ignores the others. The cross-file check of the
  hub disks (step 2 of the validation above) keeps at least half of the world's positions open to placement, so
  the fallback practically always finds a position. Two hubs may lie close together: a pair of close
  hubs leaves more room, not less, and their spacing is a balancing value. The distance applies to
  new positions only: stations and asteroids placed before it was added keep theirs until the
  development database is reset (`npm run db:reset`). The current 500 is a working value for the
  balancing pass (`P7-12`).
- `station_spawn_rules`: `mode` (`random`), `avoid_overlap_radius`. Used by: station placement.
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
    a config change. 3600 is a working value.
  - `station_scan_guarantee` (`enabled`, `min_asteroids`): while `enabled` is true, every top-up
    first places asteroids so that each station has at least `min_asteroids` asteroids that are
    not depleted within the level 1 scan range of the scanner (the smallest `scan_range_stat` at
    level 1 of the buildings that scale it, `asteroids.json`), and the creation of a station
    triggers a top-up. Those asteroids count towards the target, and the guarantee can leave the
    belt above it. A station whose range has no room left is logged and stays short. It is off
    today (`false`, `1`): the scan range alone decides what a new station can mine, and the
    owner decides whether to turn it on (roadmap item `P5-04`, open question from `P5-03`).

### `hubs.json`: NPC trading hubs

The hubs are fixed NPC trading posts on the map, run by Mars or the Moon. A player trades with
them by sending a freighter ([ADR-0009](../docs/adr/0009-hub-markets.md), roadmap section 12, "Hub
market design"). The file is validated and typed (the catalog indexes the hubs by id). Placement
reads the hub positions, to keep new stations and asteroids `min_hub_distance` (`map.json`) away
from them. The world bootstrap creates the hubs from it, with their stocks at `target_stock`, and
stores the parameters of each commodity (`apps/api`, roadmap `P6-12`); `GET /v1/hubs` prices the
stored stocks with them. The trade quote and the trip commit (`POST /v1/hubs/:hubId/quotes`,
`POST /v1/trade/trips`, roadmap `P6-05`) read the hubs, their positions and
`min_commission_rate` from it, and price with the stored parameters.

- `defaults`: `elasticity` and `spread`, used by every commodity that does not give its own.
- `min_commission_rate`: the floor under the commission on sales, a fraction in `[0, 1)`. The
  commission rate of a sale is the larger of the Trade Dock level's rate and this floor
  (`saleCommissionRate` in `packages/domain`), so 0 sets no floor. Its working value is 0; the
  owner made it a config value on 2026-12-15 and the balancing pass (`P7-12`) sets it (ADR-0009,
  section 7). Added by `P6-07`.
- `default_price_tolerance_permille`: the price tolerance, in thousandths, that the web client
  applies by default to the estimate of each trade line to set its `limit_total_credits`, a whole
  number in `[0, 1000)`. A sale accepts proceeds down to the estimate times `1 - tolerance`, a
  purchase a cost up to the estimate times `1 + tolerance`. Its value is 10 (one percent), above
  zero so that a small trade by another player between the estimate and the commit does not send
  the player back to the confirmation step (roadmap section 12, point 3). The player can change it
  on the market page; the API applies no tolerance of its own and serves the default in
  `GET /v1/catalog`. Added by `P7-04`.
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
    stock only falls from its seed. Whether any such goods exist is decided by the balancing pass
    (`P7-12`); the first values keep every commodity bought.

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

The current values are working values for the balancing pass (`P7-12`): two hubs with different
lists. The Ares Freight Depot (Mars) pays above the reference value for advanced components
(`rig_kits`, `station_parts`) and for water, which is scarce on Mars. The Tranquility Relay (the
Moon) sells water below the reference value, with a deeper stock and a lower elasticity, and
trades carbon materials, conductors, polymer parts, coolant cells and rig kits near their
reference value. Each base price lies between 0.8 and 1.4 times the `base_value_credits` of its
resource. The default elasticity is 1 and the default spread 0.1. The advanced components use a
spread of 0.15.

### `contracts.json`: delivery contracts and the Aldrin Cycler

Every week Mars and the Moon each open public delivery contracts that pay credits for advanced
components, and the goods go to the Aldrin Cycler, which crosses the map once a week on a random
straight path between opposite sides ([ADR-0011](../docs/adr/0011-delivery-contracts.md), roadmap
section 12, "Delivery contracts design"). This file holds the values of the weekly controller, the
gate, the cycler, and per issuing hub the resources it requests. The file is validated and typed.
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
  `p_max = floor(reference * max_price_permille / 1000)` (`templatePriceRange`): 1,500 to 6,000
  for `station_parts` and 1,200 to 4,800 for `rig_kits`. Both above zero, and the minimum at most
  the maximum.
- `target_fill_permille` (850): the part of the week after which a contract should be full. A
  contract filled earlier is followed by a larger one that pays less per unit, one not filled by a
  smaller one that pays more, and one filled in the last 15 percent of the week is repeated
  unchanged. From 500 to 900: 500 is the owner's "most of the week", and 900 keeps the target band
  a tenth of the week wide, so that a whole reward lies on target (`P6-15` found that the reward
  swings around a much narrower band).
- `max_step_permille` (1250): the largest factor, in thousandths, by which the reward may rise
  from one week to the next. It falls by at most the reciprocal. Above 1000.
- `min_daily_active_players` (1): the floor under the average number of daily active players, so
  an empty world still gets a contract. At least 1.
- `min_trade_dock_level` (3): the Trade Dock level from which a station may deliver, so contracts
  stay late-game content (decision D30). A level the Trade Dock can reach.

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

The optional `sink_faucet_target` holds `min_permille` and `max_permille`, whole numbers above zero
with the minimum at most the maximum: a target range for the weekly ratio of the ledger's sink
entries to its faucet entries, in thousandths. The owner made it a
config value on 2026-12-15 ([ADR-0008](../docs/adr/0008-currency-and-ledger.md), amendment). No rule
enforces it: the economy harness (`P7-06`) and the final balance pass (`P8-08`) measure the ratio
against it. The current file leaves it out, and the balancing pass (`P7-12`) decides whether to set
one.

`issuers[]` lists each issuing hub once: `hub_id`, a hub of `hubs.json` whose contract account pays
the rewards, and `templates[]`, at least one. A template opens one contract every week, so each
contract's predecessor is the contract of the week before of the same hub and resource. A hub lists
a resource at most once; two hubs may request the same resource, and a hub does not have to trade a
resource to request it. Each template has:

- `resource_id`: a resource of `resources.json` with the tag `advanced_component` (the owner
  decided that contracts request advanced materials).
- `seed_price_credits`: the reward per unit of the template's first contract, in its price range.
- `base_budget_credits`: the credits one contract can pay per daily active player (the owner's
  "base value"). A contract's budget is `floor(base_budget_credits * active_player_days / 7)` and
  its demand is the budget divided by the reward, rounded down. The smallest budget,
  `base_budget_credits * min_daily_active_players`, must buy at least
  `ceil(1000 / (1000 - target_fill_permille))` units at `p_max` (7 units with a target of 850), so
  that the smallest contract has a whole demand in the target band (ADR-0011, section 5).

The current values are working values for the balancing pass (`P7-12`). The Ares Freight Depot
(Mars) requests `station_parts` and the Tranquility Relay (the Moon) `rig_kits`, each seeded at its
reference value (3,000 and 2,400 credits). Each `base_budget_credits` makes the first contract's
demand per daily active player about what one station with a mid-level assembler makes of that
resource in a week: an assembler at level 5 of 10 runs at a speed of `1.1^4 = 1.4641`, and at an
efficiency factor of 1 it completes 4,919 cycles of `assemble_station_parts` (9,838 units) or 5,903
cycles of `assemble_rig_kits` (11,806 units) in a week, with its inputs always at hand. So
`station_parts` has 29,500,000 credits (9,833 units at 3,000) and `rig_kits` 28,300,000 (11,791
units at 2,400). This is a ceiling of what such a station makes: it ignores the mining and the
refining of the inputs, and one assembler makes only one of the two at a time.

The contracts of one week can therefore pay at most 57,800,000 credits per daily active player,
the sum of every `base_budget_credits` (`weeklyBudgetPerDailyActivePlayer`, checked by a test), times
the average number of daily active players of the week before, at least `min_daily_active_players`.

The config package may not import the domain, so it computes the price range and the cycler's
extremes with its own copies of the formulas, and `apps/api/src/game-config-contracts.test.ts`
checks that they agree with `@beltwork/domain` (`contractPriceRange`, `cyclerPathFromRandom`) and
that the real freighter meets the fastest cycler.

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
  creation. The kit pays for life support, the one building the refinery requires that the core
  lacks. Its 200 water pay the 80 of life support and the 40 of the radiators of the first session,
  and the 80 left keep the reactor and life support burning for almost three hours, long after the
  first rig comes home with 90 more.
- `starting_credits`: the starting grant, a whole number of credits of at least zero (10 000 by
  default). The treasury pays it into the wallet of every new player, as one `starting_grant`
  ledger transaction (ADR-0008). Zero opens the wallet with nothing in it and posts nothing. Used
  by: station creation. At the base prices of `hubs.json` (80 to 190 credits for a unit of water
  or metals) the default buys a few dozen units of a basic commodity, so a new player can trade
  before their first sale. The balancing pass (`P7-12`) may tune it.

Pacing target of the starter station: a new player who mines and builds sensibly has a refinery
within 20 minutes of the station's creation. The first-hour scenario
(`packages/domain/test/scenarios/first-hour.test.ts`) plays that player on this folder's config:
it builds life support at once from the kit, keeps its rig mining the most frequent asteroid
template at the expected distance to the nearest one (559 map units for the common chondrite of
the current belt), and builds the refinery as soon as it can pay for it. With the current values
the refinery is ordered when the first rig comes home, about 13.7 minutes in, and built about 17
minutes in. The station factor of `P4-04` does not change this: construction is not slowed. The
starter station has no radiators, and a factory without them runs at the efficiency floor, so the
first session (`FIRST_SESSION_TARGETS` of `first-hour.ts`) builds radiators right after the
refinery, about 19 minutes in, and the Trade Dock after them, about 22 minutes in, within its
budget of 25 minutes (`TRADE_DOCK_BUDGET_MS`). The scenario also checks that the station never runs
dry of water during the first session.
The target is the constant `REFINERY_BUDGET_MS` of that test and not a value of
these files, since nothing in the game reads it. The kit and the target are a first iteration.
The balancing pass (`P7-12`) owns both and may replace them. An earlier item that changes these
files, such as the constraint pass (`P4-08`), keeps the scenario within the target and does not
move it: a change that breaks the scenario is fixed in the same pull request (roadmap section
3.2).

### `game_assets.json` and `page-assets.json`: standalone generated images

- `game_assets[]` / `page_assets[]`: `id`, `output_path` (repository-relative `.png`), `size`
  (`<width>x<height>`), `output_background`, `master_prompt`, `asset_visual_description`. Used by:
  `scripts/generate-assets.mjs` only. The game does not read these files.

## Power, heat, water and storage

[ADR-0007](../docs/adr/0007-station-constraints.md) fixes the rules that roadmap items `P4-02` to
`P4-05` implement, and names one source for every number. Its section 11 lists every power and heat
key of `buildings.json` with what happens to it. The storage numbers are read since `P4-02`, the
power and water numbers since `P4-03`, the heat numbers and the floor since `P4-04`, and the life
support gate and the dry life support rule since `P4-05`.

Storage works in whole cubic centimetres. The capacity is the stat that
`station_constraints.storage_capacity_stat` names, summed over the buildings that scale it at their
level and rounded down to whole cm3: storage holds 60 m3 at level 1 and 40 m3 more per level, and a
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
`P5-07`, working value 6 kW per rig for `P7-12`), and their idle draw while no rig is away. Draws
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
| Power check on a mining launch (D34)     | `station_constraints.launch_power_check`, a boolean (added by `P4-03`, working value true, decided by `P7-12`)                                           | `P4-03`, `P5-07` |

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
radiators' dissipation so that storage, power, heat and water pace the first days of play as
follows. Each target is a constant of a scenario test in `packages/domain/test/scenarios/`, not a
value of these files, since nothing in the game reads it, and each has a test that a config which
misses it fails. The tools that compute the figures (`constraints.ts`) are pure functions of a
config, so the balancing pass (`P7-12`) can run them on the values it tries. The targets and the
values that meet them are working values that `P7-12` owns and may change together, with the
scenarios in the same pull request.

| Target                                                                                                                                                                                                                    | Figure with these files                                                                                                                                       | Scenario               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| Storage at level 1 holds between 8 and 15 full rig loads of the most frequent asteroid (`STORAGE_RIG_LOADS`).                                                                                                             | 10.8 loads: 60 m3 against 600 units of common chondrite of 9 250 cm3 on average (5.55 m3).                                                                    | `constraints.test.ts`  |
| The station of the first session (the core, life support, a refinery, radiators and the Trade Dock at level 1) runs its refinery at full speed with a rig away, at level 1 or 2 and with any blueprint.                   | Heat of at most 7.19 hps (a refinery at level 2 filling coolant cells) against the 7.5 hps of the radiators at level 1. Power at most 62.2 kW against 120 kW. | `constraints.test.ts`  |
| A second factory (the assembler at level 1, with the refinery and life support at level 2 that it requires) slows the station by heat with a rig away, and radiators at level 3 restore full speed. Power is never short. | Station factor from 807 to 900 with every pair of blueprints at radiators level 1, up to 1000 at level 2 for some pairs, and 1000 for all at level 3.         | `constraints.test.ts`  |
| The reactor and life support burn at most a tenth of the water that one rig brings home per hour of mining (`MAX_BURN_SHARE_OF_RIG_WATER`).                                                                               | 28.8 water an hour (0.005 and 0.003 per second) against about 393: a load of 90 water every 13.7 minutes.                                                     | `constraints.test.ts`  |
| One full rig load keeps the reactor and life support supplied for at least 3 hours (`MIN_HOURS_PER_RIG_LOAD`).                                                                                                            | 3.1 hours.                                                                                                                                                    | `constraints.test.ts`  |
| The first session never runs dry of water.                                                                                                                                                                                | The station holds 247 water when its last rig of the session is home. The rates before the pass met this target too; a kit of 80 water misses it.             | `first-hour.test.ts`   |
| A station left alone for 7 days with a continuous job comes back with nothing lost and its reactor on its baseline, and one rig launch restores full power within one trip.                                               | The 80 kW baseline carries the launch, and the trip of 13.7 minutes brings 90 water, enough for 3 hours. With a baseline of 0 the launch is refused.          | `offline-week.test.ts` |

The values that serve these targets:

- `resources.json` `base_volume_m3`: ten times the values before `P4-08` (from 7 000 cm3 for
  conductors to 40 000 cm3 for station parts), so a unit is a crate of 7 to 40 litres. The storage
  capacity is unchanged, and before the pass storage at level 1 held more than a hundred loads.
- `buildings.json` `consumes_per_sec`: water at 0.005 per second in the reactor and 0.003 in life
  support, a tenth of the rates before the pass, which burned 288 water an hour, more than half
  of what a rig brings home, and ran through a rig load in under 20 minutes. Water stays an input
  that matters through the coolant blueprints, which take 10 to 14 water a cycle.
- `buildings.json` radiators `heat_dissipation_hps`: 7.5 at level 1 (3.6 before the pass), still
  growing by 1.18 per level. With 3.6, one refinery was slowed to 72 percent with the rig home and
  55 percent with it away (ADR-0007, example 1, rows a and b).
- Unchanged and checked by the scenarios: the reactor's `power_generation_kw` (120 kW at level 1)
  and `dry_power_kw` (80 kW, above the 79 393 W bound of the launch check), the
  `efficiency_floor` (0.25), the storage capacity and the starting water (200).

The pre-built core of decision D14 still has no radiators: the first session builds them (see
`new-station.json` above). Putting them in the core instead would change D14, which is the
owner's decision; the roadmap records it as an input for `P7-12`.

## Notes

- All values are draft numbers. Times are in seconds, masses in kilograms, volumes in cubic
  meters, power in kW, and heat in abstract heat-units per second.
- The world bootstrap creates the hub state from `hubs.json`, and the trade routes of the API
  trade against it (roadmap `P6-05`). A change of a commodity's parameters reaches the prices
  when the next world bootstrap stores it (a `retune`), not when the API restarts.
- Adding a field: add it to the file's schema in `packages/game-config/src/schemas/`, describe it
  here, and run `npm run config:validate`. Adding a file: also register it in
  `packages/game-config/src/files.ts`.

## Icon generation

Per-icon visual text is stored in each config entry as `icon_visual_description`.
Each asset family config also defines:

- `icon_master_prompt`: family-level master prompt
- `icon_output_background`: family-level output background mode (`transparent` or `opaque`)

The batch generator reads these fields directly from each config file.

```bash
npm run assets:generate -- --dry-run
```

Default provider: `comfyui`.

An icon whose PNG is missing does not break the web client: the station canvas draws a plain tile
in its place, and an `<img>` of the build list falls back to the family's fallback icon
(`iconFallbackPaths` in `apps/web/src/features/station/iconPaths.ts`). This is the case of
`bld_trade_dock` (roadmap `P6-07`): its entry is in `buildings.json`, its PNG is not generated yet,
and the dry run above lists it as the one file to generate.

Generate all icon PNGs (31 files) with ComfyUI:

```powershell
$env:COMFYUI_CHECKPOINT="your_checkpoint.safetensors"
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
```

## Generation record

Last full icon batch was generated with:

- provider: `comfyui`
- checkpoint: `zavychromaxl_v80.safetensors`
- comfyui endpoint used: `http://192.168.1.224:8188`

Command used:

```bash
npm run assets:generate -- --provider comfyui --comfy-url http://192.168.1.224:8188 --comfy-checkpoint zavychromaxl_v80.safetensors
```
