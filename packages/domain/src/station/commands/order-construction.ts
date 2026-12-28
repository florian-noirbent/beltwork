import type { ConstructionBlocker } from '../../construction/blockers.js'
import { constructionCost, type ResourceQuantities } from '../../construction/level-cost.js'
import type { WaitingBuild } from '../../construction/waiting-build.js'
import { DomainError } from '../../errors.js'
import {
  isConstructionQueueSound,
  plannedBuildings,
  queuedJobBlocker,
  startNextConstruction,
} from '../construction-queue.js'
import type { StationRules } from '../rules.js'
import { isConstructionRunning, type StationState } from '../state.js'
import { isVip } from '../vip.js'
import {
  buildStationBuilding,
  type BuildingConstruction,
  type BuildOrder,
  type BuildRefusal,
} from './build.js'
import { cancelStationConstruction, type CancelRefusal } from './cancel.js'
import { debitCost, refundCost, resourceShortfall } from './cost.js'
import { upgradeStationBuilding, type UpgradeRefusal } from './upgrade.js'

type OrderResult<Refusal> =
  | { readonly ok: true; readonly state: StationState }
  | { readonly ok: false; readonly refusal: Refusal }

type QueueRefusal =
  | { readonly code: 'vip_required' }
  | ConstructionBlocker
  | { readonly code: 'insufficient_resources'; readonly missing: ResourceQuantities }

interface QueueChoice {
  /** The player asked to queue the job, so a refusal names what the queue needs. */
  readonly queue: boolean
}

/** Pays for a job and puts it last in the queue. */
function queueJob(
  state: StationState,
  job: WaitingBuild,
  definition: BuildingConstruction,
  rules: StationRules,
): OrderResult<QueueRefusal> {
  const blocker = queuedJobBlocker(state, job, definition, rules)
  if (blocker !== undefined) {
    return { ok: false, refusal: blocker }
  }
  const slots = rules.queue.waitingBuilds
  if (state.waitingBuilds.length >= slots) {
    return { ok: false, refusal: { code: 'construction_queue_full', slots } }
  }
  const cost = constructionCost(definition, job.level)
  const missing = resourceShortfall(state.inventory, cost)
  if (Object.keys(missing).length > 0) {
    return { ok: false, refusal: { code: 'insufficient_resources', missing } }
  }
  return {
    ok: true,
    state: {
      ...state,
      waitingBuilds: [...state.waitingBuilds, job],
      inventory: debitCost(state.inventory, cost),
    },
  }
}

/** Builds now or, for a VIP while a job runs, puts the construction in the queue. */
export function orderBuild(
  state: StationState,
  at: number,
  { queue, ...order }: BuildOrder & QueueChoice,
  rules: StationRules,
): OrderResult<BuildRefusal | QueueRefusal> {
  if (!isConstructionRunning(state) || !isVip(state, at)) {
    const built = buildStationBuilding(state, at, order, rules)
    return built.ok ? built : { ok: false, refusal: namedFor(queue, built.refusal) }
  }
  const { id, buildingType, slotIndex, definition } = order
  const planned = plannedBuildings(state)
  if (planned.some((building) => building.buildingType === buildingType)) {
    return { ok: false, refusal: { code: 'building_type_already_exists' } }
  }
  if (planned.some((building) => building.slotIndex === slotIndex)) {
    return { ok: false, refusal: { code: 'slot_occupied' } }
  }
  return queueJob(
    state,
    { id, buildingId: id, buildingType, slotIndex, level: 1 },
    definition,
    rules,
  )
}

/** Upgrades now or, for a VIP while a job runs, puts the upgrade in the queue. */
export function orderUpgrade(
  state: StationState,
  at: number,
  order: { readonly jobId: string; readonly buildingId: string } & QueueChoice,
  rules: StationRules,
): OrderResult<UpgradeRefusal | QueueRefusal> {
  const { jobId: id, buildingId, queue } = order
  if (!isConstructionRunning(state) || !isVip(state, at)) {
    const upgraded = upgradeStationBuilding(state, at, buildingId, rules.construction, rules)
    return upgraded.ok ? upgraded : { ok: false, refusal: namedFor(queue, upgraded.refusal) }
  }
  const building = plannedBuildings(state).find((planned) => planned.id === buildingId)
  if (building === undefined) {
    return { ok: false, refusal: { code: 'building_not_found' } }
  }
  const { buildingType, slotIndex, level } = building
  return queueJob(
    state,
    { id, buildingId, buildingType, slotIndex, level: level + 1 },
    definitionOf(buildingType, rules),
    rules,
  )
}

/** The refusals that a VIP would not get, since the job would wait. */
const BUSY_CODES: ReadonlySet<string> = new Set([
  'construction_queue_full',
  'building_under_construction',
  'building_already_upgrading',
])

function namedFor<Refusal extends { readonly code: string }>(
  queue: boolean,
  refusal: Refusal,
): Refusal | { readonly code: 'vip_required' } {
  return queue && BUSY_CODES.has(refusal.code) ? { code: 'vip_required' } : refusal
}

function definitionOf(buildingType: string, rules: StationRules): BuildingConstruction {
  const definition = rules.construction.get(buildingType)
  if (definition === undefined) {
    throw new DomainError(
      'invalid_station_state',
      `the building type ${buildingType} has no definition`,
    )
  }
  return definition
}

type NeededByQueue = { readonly code: 'needed_by_queue' }

/**
 * Cancels the running job of a building, and starts the next one at once. It is refused while a
 * waiting job needs the level.
 */
export function cancelRunningConstruction(
  state: StationState,
  at: number,
  buildingId: string,
  rules: StationRules,
): OrderResult<CancelRefusal | NeededByQueue> {
  const cancelled = cancelStationConstruction(state, at, buildingId, rules.construction)
  if (!cancelled.ok) {
    return cancelled
  }
  return isConstructionQueueSound(cancelled.state, rules)
    ? { ok: true, state: startNextConstruction(cancelled.state, at, rules) }
    : { ok: false, refusal: { code: 'needed_by_queue' } }
}

/** Takes a job out of the queue and gives its full cost back, unless a later one needs its level. */
export function cancelWaitingConstruction(
  state: StationState,
  jobId: string,
  rules: StationRules,
): OrderResult<{ readonly code: 'queue_item_not_found' } | NeededByQueue> {
  const job = state.waitingBuilds.find((waiting) => waiting.id === jobId)
  if (job === undefined) {
    return { ok: false, refusal: { code: 'queue_item_not_found' } }
  }
  const without: StationState = {
    ...state,
    waitingBuilds: state.waitingBuilds.filter((waiting) => waiting !== job),
  }
  if (!isConstructionQueueSound(without, rules)) {
    return { ok: false, refusal: { code: 'needed_by_queue' } }
  }
  const refund = constructionCost(definitionOf(job.buildingType, rules), job.level)
  return { ok: true, state: { ...without, inventory: refundCost(state.inventory, refund) } }
}
