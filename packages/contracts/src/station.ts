import { z } from 'zod'
import {
  coordinateSchema,
  countSchema,
  entityIdSchema,
  isoDateTimeSchema,
  requestUuidSchema,
  stationPlaceShape,
} from './common.js'
import {
  apiErrorSchema,
  idempotencyKeyReusedErrorSchema,
  invalidPayloadErrorSchema,
  unauthorizedErrorSchema,
  rateLimitedErrorSchema,
} from './errors.js'
import type { RouteContract } from './route.js'

/**
 * Slots are numbered from 1.
 *
 * TODO: this is a game rule, not a wire format. Move it to `@beltwork/game-config` or the domain
 * package.
 */
export const STATION_SLOT_COUNT = 10

/**
 * `constructing` until level 1 is reached, `upgrading` until an upgrade finishes, `idle` otherwise.
 */
const stationBuildingStatusSchema = z.enum(['constructing', 'idle', 'upgrading'])

export type StationBuildingStatus = z.infer<typeof stationBuildingStatusSchema>

const miningOperationStatusSchema = z.enum(['flying_to_destination', 'mining', 'returning'])

export type MiningOperationStatus = z.infer<typeof miningOperationStatusSchema>

export const resourceAmountSchema = z.strictObject({
  resource_key: z.string(),
  amount: countSchema,
})

export type ResourceAmount = z.infer<typeof resourceAmountSchema>

export const stationInventoryItemSchema = resourceAmountSchema

const stationFactoryJobStatusSchema = z.enum(['running', 'blocked', 'completed'])

export type StationFactoryJobStatus = z.infer<typeof stationFactoryJobStatusSchema>

/** See ADR-0006, section 5. */
const stationFactoryBlockedReasonSchema = z.enum(['storage_full', 'missing_inputs'])

export type StationFactoryBlockedReason = z.infer<typeof stationFactoryBlockedReasonSchema>

/** See ADR-0007, section 7. */
export const stationFactorySlowdownReasonSchema = z.enum(['low_power', 'too_hot', 'no_water'])

export type StationFactorySlowdownReason = z.infer<typeof stationFactorySlowdownReasonSchema>

/**
 * The job of a factory building (ADR-0006).
 *
 * - `target_cycles` is `null` for a continuous job.
 * - `blocked_reason` is set only while `blocked`, and the two cycle instants only while `running`.
 * - `slowdown_reason` speaks of the job's next cycle, since a running cycle keeps its duration. It
 *   is `null` at full speed and for a `completed` job.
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

const unmetPrerequisiteSchema = z.strictObject({
  building_type: z.string(),
  level: z.int().min(1),
  /** 0 without the building or while it is under construction. */
  current_level: z.int().nonnegative(),
})

/**
 * What reaching one level takes.
 *
 * - `cost`: in config order. Never credits.
 * - `duration_sec`: whole seconds from the order to the level.
 * - `unmet_prerequisites`: the order is refused with `prerequisite_not_met` while the list is not
 *   empty.
 */
const constructionLevelShape = {
  cost: z.array(resourceAmountSchema),
  duration_sec: z.int().positive(),
  unmet_prerequisites: z.array(unmetPrerequisiteSchema),
}

/**
 * What a level gives the station (ADR-0007).
 *
 * - `power_generation_w`: while supplied with water, in watts.
 * - `heat_dissipation_mhps`: in thousandths of a heat unit per second.
 * - `storage_capacity_cm3`: in cm3.
 * - `factory_level_gate`: the highest factory level it allows.
 * - `rig_cargo_units`: what each mining rig carries home at most.
 * - `drift_speed_units_per_hour`: the speed of a course that starts then.
 */
export const buildingLevelEffectKindSchema = z.enum([
  'power_generation_w',
  'heat_dissipation_mhps',
  'storage_capacity_cm3',
  'factory_level_gate',
  'rig_cargo_units',
  'drift_speed_units_per_hour',
])

export type BuildingLevelEffectKind = z.infer<typeof buildingLevelEffectKindSchema>

/** `current` is 0 while the building is under construction. */
const buildingLevelEffectSchema = z.strictObject({
  kind: buildingLevelEffectKindSchema,
  current: countSchema,
  next: countSchema,
})

/** Life support allows a factory this level, which is below the next one. */
const lifeSupportGateSchema = z.strictObject({
  allowed_level: countSchema,
})

/**
 * The level that an order would reach now: the one after the current level, or after the jobs that
 * run and wait while the player may queue another.
 *
 * - `unmet_prerequisites`, `effects` and the gate count those jobs as done too.
 * - `effects` is empty for a building that gives no stat, such as a factory.
 * - `life_support_gate` is set when the upgrade would be refused with `life_support_level_too_low`,
 *   and `null` otherwise.
 */
export const buildingNextLevelSchema = z.strictObject({
  level: z.int().min(1),
  ...constructionLevelShape,
  effects: z.array(buildingLevelEffectSchema),
  life_support_gate: lifeSupportGateSchema.nullable(),
})

export type BuildingNextLevel = z.infer<typeof buildingNextLevelSchema>

/**
 * A building placed in a slot.
 *
 * - `level` is 0 while it is under construction.
 * - The upgrade instants are set only while it is constructing or upgrading.
 * - `next_level` is the level being reached or the one an order would reach. It is `null` when that
 *   is above the maximum level.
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
 * A type players may build that the station neither has nor waits for, with what level 1 takes. The
 * prerequisites count the jobs of the queue as done when the player may queue another.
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
 * - `return_origin_progress` is set only while `returning`: the fraction of the full trip still to
 *   fly.
 * - `quantity_target` is the haul reserved at launch, or after a recall the units mined by then
 *   (ADR-0010).
 * - `estimated_asteroid_remaining_units` comes from the player's latest scan.
 * - `asteroid_remaining_units_at_launch` is `null` for an operation older than the reservation.
 * - `mining_rate_units_per_min` and `travel_ms` (one way) are fixed at launch.
 */
export const activeMiningOperationSchema = z.strictObject({
  id: entityIdSchema,
  asteroid_id: entityIdSchema,
  status: miningOperationStatusSchema,
  started_at: isoDateTimeSchema,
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

/** `position` counts from 1. The first job starts at the instant the running one ends. */
const waitingBuildSchema = z.strictObject({
  id: entityIdSchema,
  position: z.int().positive(),
  /** Not in `buildings` yet for the construction of a new building, which has `level` 1. */
  building_id: entityIdSchema,
  building_type: z.string(),
  slot_index: z.int().min(1).max(STATION_SLOT_COUNT),
  level: z.int().positive(),
})

/** `position` counts from 1. The first trip starts at the instant a rig is home. */
const waitingTripSchema = z.strictObject({
  id: entityIdSchema,
  position: z.int().positive(),
  asteroid_id: entityIdSchema,
})

/** In whole watts (ADR-0007, section 4). */
const stationPowerStatusSchema = z.strictObject({
  generation_w: countSchema,
  demand_w: countSchema,
  /** 1000 when nothing draws. */
  factor_permille: z.int().min(0).max(1000),
})

/** In thousandths of a heat unit per second (ADR-0007, section 5). */
const stationHeatStatusSchema = z.strictObject({
  production_mhps: countSchema,
  dissipation_mhps: countSchema,
  /** 1000 when nothing produces heat. */
  factor_permille: z.int().min(0).max(1000),
})

/** In whole cm3 (ADR-0007, section 8). */
const stationStorageStatusSchema = z.strictObject({
  used_cm3: countSchema,
  /** 0 without built storage. */
  capacity_cm3: countSchema,
  /** No factory cycle starts and no rig launches while it is true. Exactly full is not over. */
  over_capacity: z.boolean(),
})

/**
 * A resource that the buildings burn continuously (ADR-0007, section 6).
 *
 * `dry_at` holds while nothing else takes or adds the resource. It is `null` while the resource is
 * `dry`, and for an instant after the year 9999.
 */
const stationBurnedResourceSchema = z.strictObject({
  resource_key: z.string(),
  rate_millionths_per_ms: z.int().positive(),
  dry: z.boolean(),
  dry_at: isoDateTimeSchema.nullable(),
})

/**
 * The constraint figures of the station (ADR-0007).
 *
 * - `life_support_dry` holds the efficiency at the floor.
 * - `efficiency_permille` is the share of full speed at which a cycle that starts now runs.
 * - `slowdown_reason` is `null` at full speed.
 * - `allowed_factory_level` is 0 without built life support.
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

const stationMiningRigSchema = z.strictObject({
  cargo_units: z.int().positive(),
  move_speed_units_per_min: z.number().positive(),
})

/**
 * What a course that starts now is like, and where it may end (ADR-0020), so that a client can show
 * it before the player sets it (`courseEnd` of `@beltwork/domain`).
 */
const stationDriftSchema = z.strictObject({
  speed_units_per_hour: z.number().positive(),
  /** The longest course. */
  reach_units: z.number().positive(),
  consumes: z.array(
    z.strictObject({ resource_key: z.string(), rate_millionths_per_ms: z.int().positive() }),
  ),
  min_border_distance: z.number().nonnegative(),
  min_hub_distance: z.number().nonnegative(),
  /** Between the places where two stations park. */
  min_station_distance: z.number().nonnegative(),
})

/** Cosmetic (`station_tiers` of `gameconfig/buildings.json`). */
const stationVisualTierSchema = z.strictObject({
  tier: z.int().positive(),
  /** The levels of all the buildings, which the tiers count. */
  total_levels: countSchema,
  /** From which the station has this tier. */
  min_total_levels: countSchema,
  /** `null` at the highest tier. */
  next: z.strictObject({ name: z.string(), min_total_levels: countSchema }).nullable(),
  name: z.string().min(1),
})

/**
 * The player's station. Every command that changes the station returns it too.
 *
 * - `mining_rig_capacity` is the rigs the docks can have out at once.
 * - `docks_mining_rate_units_per_min` is the rate of a rig launched now, before the asteroid's
 *   yield multiplier. `null` without built docks, like `mining_rig`.
 * - `freighter_capacity` is the freighters the Trade Dock can have out at once, 0 without a built
 *   one.
 * - `drift` is `null` without built Station Thrusters.
 * - `construction_queue` and `mining_queue` hold what waits. `capacity` is how much may wait at
 *   once: 0 without VIP, where what already waits still starts.
 * - `next_change_at` is the instant at which the station next changes without a command, so a
 *   client asks for a new snapshot then. `null` when nothing will change, or not before the year
 *   9999.
 */
export const stationSnapshotResponseSchema = z.strictObject({
  id: entityIdSchema,
  ...stationPlaceShape,
  inventory: z.array(stationInventoryItemSchema),
  buildings: z.array(stationBuildingSchema),
  buildable_buildings: z.array(buildableBuildingSchema),
  mining_rig_capacity: countSchema,
  docks_mining_rate_units_per_min: z.number().positive().nullable(),
  mining_rig: stationMiningRigSchema.nullable(),
  freighter_capacity: countSchema,
  drift: stationDriftSchema.nullable(),
  active_mining_operations: z.array(activeMiningOperationSchema),
  construction_queue: z.strictObject({
    capacity: countSchema,
    jobs: z.array(waitingBuildSchema),
  }),
  mining_queue: z.strictObject({ capacity: countSchema, trips: z.array(waitingTripSchema) }),
  status: stationStatusSchema,
  next_change_at: isoDateTimeSchema.nullable(),
  tier: stationVisualTierSchema,
})

export type StationSnapshotResponse = z.infer<typeof stationSnapshotResponseSchema>

/**
 * A VIP's order always waits its turn while it cannot start. With `true`, the player asked for
 * that, so an order that cannot wait for want of VIP is refused with `vip_required`.
 */
export const queueChoiceSchema = z.boolean().default(false)

export const createStationBuildingRequestSchema = z.object({
  building_type: z.string().min(1),
  slot_index: z.number().int().min(1).max(STATION_SLOT_COUNT),
  queue: queueChoiceSchema,
})

/** An id that is not a UUID answers `404 building_not_found`. */
export const stationBuildingParamsSchema = z.object({
  buildingId: z.string().min(1),
})

const upgradeStationBuildingRequestSchema = z.object({
  action: z.literal('upgrade'),
  queue: queueChoiceSchema,
})

/** Refunds the cost of the construction or the upgrade. */
const cancelStationBuildingRequestSchema = z.object({
  action: z.literal('cancel'),
})

/** Whatever holds the slot, a building or a waiting construction, takes the building's old one. */
const moveStationBuildingRequestSchema = z.object({
  action: z.literal('move'),
  slot_index: z.int().min(1).max(STATION_SLOT_COUNT),
})

const updateStationBuildingRequestSchema = z.discriminatedUnion('action', [
  upgradeStationBuildingRequestSchema,
  cancelStationBuildingRequestSchema,
  moveStationBuildingRequestSchema,
])

const waitingBuildParamsSchema = z.object({
  jobId: requestUuidSchema,
})

/** The station discards what it holds when that is less than `amount`. */
const discardGoodsRequestSchema = z.object({
  resource_key: z.string().min(1),
  amount: z.int().min(1),
})

/** Where the player dropped the station. The course may end before it. */
const setStationCourseRequestSchema = z.object({
  x: coordinateSchema,
  y: coordinateSchema,
})

const stationNotFoundErrorSchema = apiErrorSchema(['station_not_found'])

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
      'Start the construction of a building in an empty slot, or queue it for a VIP while a job runs. Takes its cost at once.',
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
        'vip_required',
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
      'Upgrade a building to its next level, which waits its turn for a VIP while a job runs, cancel its running construction or upgrade with a full refund, or move it to another slot, where it swaps places with what stands there.',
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
        'vip_required',
        'insufficient_resources',
        'construction_not_running',
        'needed_by_queue',
      ]),
      422: idempotencyKeyReusedErrorSchema,
      429: rateLimitedErrorSchema,
    },
  },
  cancelWaitingBuild: {
    method: 'DELETE',
    path: '/v1/station/construction-queue/:jobId',
    summary:
      'Take a waiting construction or upgrade out of the queue with a full refund. Answers with the station snapshot.',
    params: waitingBuildParamsSchema,
    idempotent: true,
    rateLimit: 'write',
    responses: {
      200: stationSnapshotResponseSchema,
      400: invalidPayloadErrorSchema,
      401: unauthorizedErrorSchema,
      404: apiErrorSchema(['station_not_found', 'queue_item_not_found']),
      409: apiErrorSchema(['needed_by_queue']),
      422: idempotencyKeyReusedErrorSchema,
      429: rateLimitedErrorSchema,
    },
  },
  setCourse: {
    method: 'PUT',
    path: '/v1/station/course',
    summary:
      'Send the station drifting towards a place on the map, or stop it with the place where it is. Answers with the station snapshot.',
    body: setStationCourseRequestSchema,
    idempotent: true,
    rateLimit: 'write',
    responses: {
      200: stationSnapshotResponseSchema,
      400: invalidPayloadErrorSchema,
      401: unauthorizedErrorSchema,
      404: stationNotFoundErrorSchema,
      409: apiErrorSchema(['thrusters_required']),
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
