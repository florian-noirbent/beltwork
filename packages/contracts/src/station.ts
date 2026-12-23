import { z } from 'zod'
import { coordinateSchema, countSchema, entityIdSchema, isoDateTimeSchema } from './common.js'
import {
  apiErrorSchema,
  idempotencyKeyReusedErrorSchema,
  invalidPayloadErrorSchema,
  unauthorizedErrorSchema,
  rateLimitedErrorSchema,
} from './errors.js'
import type { RouteContract } from './route.js'

/**
 * Number of building slots of a station. Slots are numbered from 1.
 *
 * TODO: this is a game rule, not a wire format. Move it to `@beltwork/game-config` (or the
 * domain package) once one owns station rules (roadmap sections 3.1 and 3.4), and derive the
 * schema bounds below from that value.
 */
export const STATION_SLOT_COUNT = 10

/**
 * State of a building: `constructing` from the build order until it reaches level 1, `upgrading`
 * from the upgrade request until the upgrade is finalised, and `idle` otherwise.
 */
export const stationBuildingStatusSchema = z.enum(['constructing', 'idle', 'upgrading'])

export type StationBuildingStatus = z.infer<typeof stationBuildingStatusSchema>

/** Phase of a mining operation that has not completed yet. */
export const miningOperationStatusSchema = z.enum(['flying_to_destination', 'mining', 'returning'])

export type MiningOperationStatus = z.infer<typeof miningOperationStatusSchema>

/** Whole units of one resource, such as one line of a construction cost. */
export const resourceAmountSchema = z.strictObject({
  resource_key: z.string(),
  amount: countSchema,
})

export type ResourceAmount = z.infer<typeof resourceAmountSchema>

/** One resource held by the station, in whole units (the column is `bigint`, ADR-0004). */
export const stationInventoryItemSchema = resourceAmountSchema

export type StationInventoryItem = z.infer<typeof stationInventoryItemSchema>

/** State of a factory job (ADR-0006, section 5). */
export const stationFactoryJobStatusSchema = z.enum(['running', 'blocked', 'completed'])

export type StationFactoryJobStatus = z.infer<typeof stationFactoryJobStatusSchema>

/**
 * Why a blocked factory job cannot start its next cycle (ADR-0006, section 5): the station is
 * over its storage capacity, or it lacks an input of one cycle.
 */
export const stationFactoryBlockedReasonSchema = z.enum(['storage_full', 'missing_inputs'])

export type StationFactoryBlockedReason = z.infer<typeof stationFactoryBlockedReasonSchema>

/**
 * Why a factory job runs below full speed (ADR-0007, section 7): life support is dry
 * (`no_water`), power covers less of the demand than dissipation covers of the heat
 * (`low_power`), or the reverse (`too_hot`).
 */
export const stationFactorySlowdownReasonSchema = z.enum(['low_power', 'too_hot', 'no_water'])

export type StationFactorySlowdownReason = z.infer<typeof stationFactorySlowdownReasonSchema>

/**
 * The job of a factory building (ADR-0006).
 *
 * - `target_cycles` is the number of cycles of a batch job, or `null` for a continuous job.
 * - `blocked_reason` is set only while `blocked`.
 * - `cycle_started_at` and `cycle_finish_at` are set only while `running`: the cycle in progress,
 *   whose inputs are taken and whose outputs arrive at its finish.
 * - `slowdown_reason` names why the station runs below full speed: the `slowdown_reason` of the
 *   snapshot's `status`, the reason of the factor that a cycle starting at the snapshot's instant
 *   gets, for a job that is `running` or `blocked`. It is `null` at full speed and for a
 *   `completed` job, which starts no cycle. A running cycle keeps the duration of the factor at its
 *   start (ADR-0007, section 7), so the reason speaks of the job's next cycle.
 */
export const stationFactoryJobSchema = z.strictObject({
  blueprint_id: z.string(),
  status: stationFactoryJobStatusSchema,
  blocked_reason: stationFactoryBlockedReasonSchema.nullable(),
  target_cycles: z.int().positive().nullable(),
  cycles_completed: countSchema,
  cycle_started_at: isoDateTimeSchema.nullable(),
  cycle_finish_at: isoDateTimeSchema.nullable(),
  slowdown_reason: stationFactorySlowdownReasonSchema.nullable(),
})

export type StationFactoryJob = z.infer<typeof stationFactoryJobSchema>

/** A prerequisite of a building that the station does not meet yet. */
export const unmetPrerequisiteSchema = z.strictObject({
  /** The building the prerequisite requires. */
  building_type: z.string(),
  /** The level it requires. */
  level: z.int().min(1),
  /** The level the station has: 0 without the building or while it is under construction. */
  current_level: z.int().nonnegative(),
})

export type UnmetPrerequisite = z.infer<typeof unmetPrerequisiteSchema>

/**
 * What reaching one level of a building takes, shared by a buildable entry (level 1) and the next
 * level of a placed building:
 *
 * - `cost`: the resources it takes, in the order of `base_build_cost`, then the resources that only
 *   the building's `level_extra_costs` add at that level, then the resources that only its
 *   `stat_increase_costs` add because the level raises their stat, in config order. Never credits.
 * - `duration_sec`: whole seconds from the order to the level.
 * - `unmet_prerequisites`: the prerequisites the station does not meet for it, in config order.
 *   The order is refused with `prerequisite_not_met` while the list is not empty.
 */
const constructionLevelShape = {
  cost: z.array(resourceAmountSchema),
  duration_sec: z.int().positive(),
  unmet_prerequisites: z.array(unmetPrerequisiteSchema),
}

/**
 * A stat that a building gives its station, as a level changes it: a station constraint (ADR-0007)
 * or the cargo of the mining rigs:
 *
 * - `power_generation_w`: the generation of a generator while it is supplied with water, in whole
 *   watts. A dry generator gives its baseline whatever its level.
 * - `heat_dissipation_mhps`: the heat it dissipates, in thousandths of a heat unit per second.
 * - `storage_capacity_cm3`: the storage capacity it gives, in whole cubic centimetres.
 * - `factory_level_gate`: the highest factory level it allows (the life support gate).
 * - `rig_cargo_units`: the units each of its mining rigs carries home at most.
 */
export const buildingLevelEffectKindSchema = z.enum([
  'power_generation_w',
  'heat_dissipation_mhps',
  'storage_capacity_cm3',
  'factory_level_gate',
  'rig_cargo_units',
])

export type BuildingLevelEffectKind = z.infer<typeof buildingLevelEffectKindSchema>

/**
 * One stat of {@link buildingLevelEffectKindSchema} at the building's `current` level (0 while it
 * is under construction) and at the `next` one.
 */
export const buildingLevelEffectSchema = z.strictObject({
  kind: buildingLevelEffectKindSchema,
  current: countSchema,
  next: countSchema,
})

export type BuildingLevelEffect = z.infer<typeof buildingLevelEffectSchema>

/**
 * The life support gate that refuses a factory's next level: the highest level that the station's
 * life support allows a factory, below the next level.
 */
export const lifeSupportGateSchema = z.strictObject({
  allowed_level: countSchema,
})

export type LifeSupportGate = z.infer<typeof lifeSupportGateSchema>

/**
 * The level after a placed building's current one, `level`, with what reaching it takes
 * (`constructionLevelShape`), and:
 *
 * - `effects`: the station constraint stats the building gives, at its current level and at
 *   `level`, in the order of {@link buildingLevelEffectKindSchema}. Empty for a building that gives
 *   none, such as a factory.
 * - `life_support_gate`: set when the building is a factory and `level` is above the level that
 *   the station's life support allows (`allowed_level`). The upgrade is then refused with
 *   `life_support_level_too_low`, which the API checks after the prerequisites and before the
 *   construction queue. `null` otherwise. The gate is a field of the next level, like the unmet
 *   prerequisites, because it is a condition of reaching that level: a building at its maximum
 *   level has no next level and no gate to show.
 */
export const buildingNextLevelSchema = z.strictObject({
  level: z.int().min(1),
  ...constructionLevelShape,
  effects: z.array(buildingLevelEffectSchema),
  life_support_gate: lifeSupportGateSchema.nullable(),
})

export type BuildingNextLevel = z.infer<typeof buildingNextLevelSchema>

/**
 * A building placed in a slot. Its `level` is 0 while it is under construction.
 *
 * - `upgrade_started_at` and `upgrade_finish_at` are set only while it is constructing or
 *   upgrading: the order and the instant it reaches its next level.
 * - `factory_job` is the job of a factory building, or `null` when it has none.
 * - `next_level` is the level after `level` ({@link buildingNextLevelSchema}): while the building
 *   is constructing or upgrading, the level it is reaching, whose cost was taken at the order, and
 *   otherwise the level an upgrade would start. It is `null` when `level` is the building's
 *   `max_level`, and for a building type the game config no longer has.
 */
export const stationBuildingSchema = z.strictObject({
  id: entityIdSchema,
  building_type: z.string(),
  level: z.int().nonnegative(),
  status: stationBuildingStatusSchema,
  upgrade_started_at: isoDateTimeSchema.nullable(),
  upgrade_finish_at: isoDateTimeSchema.nullable(),
  slot_index: z.int().min(1).max(STATION_SLOT_COUNT),
  factory_job: stationFactoryJobSchema.nullable(),
  next_level: buildingNextLevelSchema.nullable(),
})

export type StationBuilding = z.infer<typeof stationBuildingSchema>

/**
 * A building type the game lets players build (`enabled` in `buildings.json`) that the station
 * does not have yet, with what its construction (level 1) takes (`constructionLevelShape`).
 */
export const buildableBuildingSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  ...constructionLevelShape,
})

export type BuildableBuilding = z.infer<typeof buildableBuildingSchema>

/**
 * A mining operation that has not completed.
 *
 * - `phase_finish_at` is nullable because the column is; every phase the API starts sets it.
 * - `return_origin_progress` is set only while `returning`: the fraction (0 to 1) of the full
 *   trip the rig still has to fly, which is below 1 when it was recalled on the way out.
 * - `quantity_target` is the haul: the units the launch reserved on the asteroid, or after a
 *   recall the units mined by then (ADR-0010).
 * - `estimated_asteroid_remaining_units` is the player's latest scan of the asteroid, if any.
 * - `asteroid_remaining_units_at_launch` is the units the asteroid had left just after this
 *   launch's reservation, or `null` for an operation launched before the reservation existed.
 * - `mining_rate_units_per_min` is the units the rig mines in one minute, fixed at launch: the
 *   rig's mining speed times the docks' rate multiplier at their level then times the asteroid's
 *   yield multiplier (roadmap item `P5-02`). It sets how long the rig mines, not how much.
 * - `travel_ms` is the one-way flight time between the station and the asteroid, in whole
 *   milliseconds, fixed at launch. With the phase's end and the mining rate it gives the instant
 *   the rig is home (`miningOperationHomeAt` of `@beltwork/domain`, roadmap item `P5-06`).
 */
export const activeMiningOperationSchema = z.strictObject({
  id: entityIdSchema,
  asteroid_id: entityIdSchema,
  status: miningOperationStatusSchema,
  phase_started_at: isoDateTimeSchema,
  phase_finish_at: isoDateTimeSchema.nullable(),
  return_origin_progress: z.number().min(0).max(1).nullable(),
  quantity: countSchema,
  quantity_target: countSchema,
  cargo_capacity: countSchema,
  estimated_asteroid_remaining_units: countSchema.nullable(),
  asteroid_remaining_units_at_launch: countSchema.nullable(),
  mining_rate_units_per_min: z.number().positive(),
  travel_ms: countSchema,
})

export type ActiveMiningOperation = z.infer<typeof activeMiningOperationSchema>

/** Generation against demand (ADR-0007, section 4), in whole watts. */
export const stationPowerStatusSchema = z.strictObject({
  generation_w: countSchema,
  demand_w: countSchema,
  /** `min(1000, floor(1000 * generation / demand))`, 1000 when nothing draws. */
  factor_permille: z.int().min(0).max(1000),
})

/** Heat produced against dissipation (ADR-0007, section 5), in thousandths of a heat unit per second. */
export const stationHeatStatusSchema = z.strictObject({
  production_mhps: countSchema,
  dissipation_mhps: countSchema,
  /** `min(1000, floor(1000 * dissipation / production))`, 1000 when nothing produces heat. */
  factor_permille: z.int().min(0).max(1000),
})

/** Storage use against capacity (ADR-0007, section 8), in whole cubic centimetres. */
export const stationStorageStatusSchema = z.strictObject({
  used_cm3: countSchema,
  /** 0 without built storage. */
  capacity_cm3: countSchema,
  /**
   * Whether the use is above the capacity: factory cycles do not start and mining launches are
   * refused with `storage_full`. Exactly full is not over.
   */
  over_capacity: z.boolean(),
})

/**
 * A resource that the station's buildings burn continuously (ADR-0007, section 6).
 *
 * - `rate_millionths_per_ms`: the total burn rate, in millionths of a unit per millisecond (`3`
 *   for a reactor and life support burning 0.002 and 0.001 water per second).
 * - `dry`: the station holds none of it, so its consumers are dry.
 * - `dry_at`: the instant it runs dry at this rate. It holds while nothing else takes or adds the
 *   resource: a factory input, a rig's cargo or a purchase moves it. `null` while it is dry, and
 *   for an instant after the year 9999, which a timestamp cannot name: `dry` tells the two apart.
 */
export const stationBurnedResourceSchema = z.strictObject({
  resource_key: z.string(),
  rate_millionths_per_ms: z.int().positive(),
  dry: z.boolean(),
  dry_at: isoDateTimeSchema.nullable(),
})

/**
 * The station's constraint figures at the instant of the snapshot (ADR-0007, roadmap item
 * `P4-06`):
 *
 * - `power`, `heat` and `storage`: the three balances.
 * - `burned_resources`: every resource the station burns, in resource key order.
 * - `life_support_dry`: built life support lacks a resource it burns, which holds the efficiency
 *   at the floor.
 * - `efficiency_permille`: the station efficiency factor of ADR-0007, section 7, in thousandths: a
 *   factory cycle that starts now runs at this share of its full speed.
 * - `slowdown_reason`: why `efficiency_permille` is below 1000 (`no_water`, `low_power` or
 *   `too_hot`, chosen as section 7 says), or `null` at full speed.
 * - `allowed_factory_level`: the highest level that life support allows a factory, 0 without
 *   built life support.
 */
export const stationStatusSchema = z.strictObject({
  power: stationPowerStatusSchema,
  heat: stationHeatStatusSchema,
  storage: stationStorageStatusSchema,
  burned_resources: z.array(stationBurnedResourceSchema),
  life_support_dry: z.boolean(),
  efficiency_permille: z.int().min(1).max(1000),
  slowdown_reason: stationFactorySlowdownReasonSchema.nullable(),
  allowed_factory_level: countSchema,
})

export type StationStatus = z.infer<typeof stationStatusSchema>

/** The rig of a station's mining docks (`mining_rig` of the station snapshot). */
export const stationMiningRigSchema = z.strictObject({
  cargo_units: z.int().positive(),
  move_speed_units_per_min: z.number().positive(),
})

export type StationMiningRig = z.infer<typeof stationMiningRigSchema>

/**
 * A station's visual tier (`station_tiers` of `gameconfig/buildings.json`): the highest tier whose
 * `min_total_levels` the sum of its built building levels reaches, and that tier's name. It picks
 * the station's image and is cosmetic: there is no station level (ADR-0005).
 */
export const stationVisualTierSchema = z.strictObject({
  tier: z.int().positive(),
  name: z.string().min(1),
})

export type StationVisualTier = z.infer<typeof stationVisualTierSchema>

/**
 * The player's station. Returned by `GET /v1/station` and by every command that changes the
 * station (build, upgrade, discard, start and stop production, start and recall mining), so the client
 * replaces its state with it.
 *
 * - `mining_rig_capacity` is the rigs the mining docks can have out at once, 0 without built
 *   docks.
 * - `docks_mining_rate_units_per_min` is the units a rig launched now mines in one minute before
 *   the asteroid's yield multiplier: the rig's mining speed times the docks' rate multiplier at
 *   their level. A launch at an asteroid multiplies it by the asteroid's `yield_multiplier`
 *   (`GET /v1/map`) and stores the result on the operation (`mining_rate_units_per_min`). `null`
 *   without built docks.
 * - `mining_rig` is the rig the docks send out now: the units it carries at most (`cargo_units`),
 *   which grow with the level of the docks, and its flight speed in map units per minute
 *   (`move_speed_units_per_min`), from the docks in `gameconfig/buildings.json`. With the mining
 *   rate it lets a client preview a trip
 *   (`previewMiningTrip` of `@beltwork/domain`, roadmap item `P5-06`). `null` without built docks.
 * - `status` is the station's constraint figures ({@link stationStatusSchema}).
 * - `next_change_at` is the instant at which the station next changes by itself, without a command
 *   (`nextChangeAt` of the domain): the end of a running factory cycle, the finish of a
 *   construction or an upgrade, the end of a mining phase, the arrival or the return of a trade
 *   trip, the instant a burned resource runs dry, or the instant burning brings an over-capacity
 *   station to its capacity. What the snapshot shows goes stale then, so a client that shows it
 *   asks for a new one at that instant. `null` when nothing will change without a command, and
 *   when the next change is after the year 9999, which a timestamp cannot name (a dry instant of
 *   a station that holds billions of units of a burned resource, as for `dry_at`).
 * - `tier` is the station's visual tier ({@link stationVisualTierSchema}).
 */
export const stationSnapshotResponseSchema = z.strictObject({
  id: entityIdSchema,
  x: coordinateSchema,
  y: coordinateSchema,
  inventory: z.array(stationInventoryItemSchema),
  buildings: z.array(stationBuildingSchema),
  buildable_buildings: z.array(buildableBuildingSchema),
  mining_rig_capacity: countSchema,
  docks_mining_rate_units_per_min: z.number().positive().nullable(),
  mining_rig: stationMiningRigSchema.nullable(),
  active_mining_operations: z.array(activeMiningOperationSchema),
  status: stationStatusSchema,
  next_change_at: isoDateTimeSchema.nullable(),
  tier: stationVisualTierSchema,
})

export type StationSnapshotResponse = z.infer<typeof stationSnapshotResponseSchema>

/** `POST /v1/station/buildings` body. */
export const createStationBuildingRequestSchema = z.object({
  building_type: z.string().min(1),
  slot_index: z.number().int().min(1).max(STATION_SLOT_COUNT),
})

export type CreateStationBuildingRequest = z.infer<typeof createStationBuildingRequestSchema>

/**
 * Path parameters of `PATCH /v1/station/buildings/:buildingId` and of the production routes
 * (`/v1/station/buildings/:buildingId/production`). Any non-empty id is accepted here; an id that
 * is not a UUID answers `404 building_not_found`.
 */
export const stationBuildingParamsSchema = z.object({
  buildingId: z.string().min(1),
})

export type StationBuildingParams = z.infer<typeof stationBuildingParamsSchema>

/** `PATCH /v1/station/buildings/:buildingId` body that starts the upgrade to the next level. */
export const upgradeStationBuildingRequestSchema = z.object({
  action: z.literal('upgrade'),
})

export type UpgradeStationBuildingRequest = z.infer<typeof upgradeStationBuildingRequestSchema>

/**
 * `PATCH /v1/station/buildings/:buildingId` body that cancels the building's running construction
 * or upgrade and refunds its cost.
 */
export const cancelStationBuildingRequestSchema = z.object({
  action: z.literal('cancel'),
})

export type CancelStationBuildingRequest = z.infer<typeof cancelStationBuildingRequestSchema>

/** `PATCH /v1/station/buildings/:buildingId` body: one action on the building. */
export const updateStationBuildingRequestSchema = z.discriminatedUnion('action', [
  upgradeStationBuildingRequestSchema,
  cancelStationBuildingRequestSchema,
])

export type UpdateStationBuildingRequest = z.infer<typeof updateStationBuildingRequestSchema>

/**
 * `POST /v1/station/inventory/discard` body: the resource to throw away and the most units of it.
 * The station discards what it holds when that is less than `amount`, since it may have burned or
 * used some since the client read its snapshot.
 */
export const discardGoodsRequestSchema = z.object({
  resource_key: z.string().min(1),
  amount: z.int().min(1),
})

export type DiscardGoodsRequest = z.infer<typeof discardGoodsRequestSchema>

/** `404 station_not_found`: the player has no station. */
export const stationNotFoundErrorSchema = apiErrorSchema(['station_not_found'])

export const stationRoutes = {
  getStation: {
    method: 'GET',
    path: '/v1/station',
    summary: "Return the current player's station snapshot.",
    responses: {
      200: stationSnapshotResponseSchema,
      401: unauthorizedErrorSchema,
      404: stationNotFoundErrorSchema,
    },
  },
  createBuilding: {
    method: 'POST',
    path: '/v1/station/buildings',
    summary:
      'Start the construction of a building in an empty slot: takes its cost and starts its timer.',
    body: createStationBuildingRequestSchema,
    idempotent: true,
    rateLimit: 'write',
    responses: {
      200: stationSnapshotResponseSchema,
      400: z.union([
        invalidPayloadErrorSchema,
        apiErrorSchema(['unsupported_building_type', 'invalid_slot_index']),
      ]),
      401: unauthorizedErrorSchema,
      404: stationNotFoundErrorSchema,
      409: apiErrorSchema([
        'slot_occupied',
        'building_type_already_exists',
        'prerequisite_not_met',
        'construction_queue_full',
        'insufficient_resources',
      ]),
      422: idempotencyKeyReusedErrorSchema,
      429: rateLimitedErrorSchema,
    },
  },
  updateBuilding: {
    method: 'PATCH',
    path: '/v1/station/buildings/:buildingId',
    summary:
      'Upgrade a building to its next level, or cancel its running construction or upgrade with a full refund.',
    params: stationBuildingParamsSchema,
    body: updateStationBuildingRequestSchema,
    idempotent: true,
    rateLimit: 'write',
    responses: {
      200: stationSnapshotResponseSchema,
      400: invalidPayloadErrorSchema,
      401: unauthorizedErrorSchema,
      404: apiErrorSchema(['station_not_found', 'building_not_found']),
      409: apiErrorSchema([
        'building_under_construction',
        'building_already_upgrading',
        'max_level_reached',
        'life_support_level_too_low',
        'prerequisite_not_met',
        'construction_queue_full',
        'insufficient_resources',
        'construction_not_running',
      ]),
      422: idempotencyKeyReusedErrorSchema,
      429: rateLimitedErrorSchema,
    },
  },
  discardGoods: {
    method: 'POST',
    path: '/v1/station/inventory/discard',
    summary:
      'Throw goods of the inventory away for nothing, which frees storage. Answers with the station snapshot.',
    body: discardGoodsRequestSchema,
    idempotent: true,
    rateLimit: 'write',
    responses: {
      200: stationSnapshotResponseSchema,
      400: invalidPayloadErrorSchema,
      401: unauthorizedErrorSchema,
      404: stationNotFoundErrorSchema,
      409: apiErrorSchema(['insufficient_inventory']),
      422: idempotencyKeyReusedErrorSchema,
      429: rateLimitedErrorSchema,
    },
  },
} as const satisfies Record<string, RouteContract>
