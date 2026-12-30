import { constructionBlockers, type ConstructionBlocker } from '../construction/blockers.js'
import type { BuildingLevels } from '../construction/prerequisites.js'
import type { WaitingBuild } from '../construction/waiting-build.js'
import type { BuildingConstruction } from './commands/build.js'
import { startConstruction } from './commands/start-construction.js'
import { factoryLevelGate } from './life-support.js'
import type { StationRules } from './rules.js'
import { isConstructionRunning, type StationBuildingState, type StationState } from './state.js'

export type PlannedBuilding = Pick<
  StationBuildingState,
  'id' | 'buildingType' | 'slotIndex' | 'level'
>

/** The buildings as they will be once the running job and every waiting one are done. */
export function plannedBuildings(
  state: Pick<StationState, 'buildings' | 'waitingBuilds'>,
): readonly PlannedBuilding[] {
  const planned = new Map(
    state.buildings.map(({ id, buildingType, slotIndex, level, upgrade }) => [
      id,
      { id, buildingType, slotIndex, level: upgrade === null ? level : level + 1 },
    ]),
  )
  for (const { buildingId: id, buildingType, slotIndex, level } of state.waitingBuilds) {
    planned.set(id, { id, buildingType, slotIndex, level })
  }
  return [...planned.values()]
}

export function plannedBuildingLevels(
  state: Pick<StationState, 'buildings' | 'waitingBuilds'>,
): BuildingLevels {
  return new Map(plannedBuildings(state).map(({ buildingType, level }) => [buildingType, level]))
}

/** Every reason why a job may not come after every job of the queue, whose length it ignores. */
export function queuedJobBlockers(
  state: Pick<StationState, 'buildings' | 'waitingBuilds'>,
  job: Omit<WaitingBuild, 'id'>,
  definition: BuildingConstruction,
  rules: Pick<StationRules, 'factoryBuildings' | 'lifeSupport'>,
): ConstructionBlocker[] {
  const levels = plannedBuildingLevels(state)
  // As for an immediate order, the life support gate caps upgrades only.
  const gate = job.level === 1 ? undefined : factoryLevelGate(job.buildingType, levels, rules)
  return constructionBlockers(definition, job.level, {
    levels,
    statuses: [],
    ...(gate === undefined ? {} : { factoryLevelGate: gate }),
  })
}

/**
 * Whether `next`, the station of `before` without one job, takes from a waiting job something it
 * needs: the level below its own, or what its level requires. What a config change after the order
 * already keeps from a job does not count: the job starts in its turn all the same.
 */
export function isNeededByQueue(
  before: StationState,
  next: StationState,
  rules: StationRules,
): boolean {
  const problemsBefore = waitingJobProblems(before, rules)
  return [...waitingJobProblems(next, rules)].some((problem) => !problemsBefore.has(problem))
}

/**
 * Why waiting jobs could not be ordered in their place in the queue, one key per job and reason. A
 * blocker's key holds the level reached so far, so a cancel that lowers it gives a new key.
 */
function waitingJobProblems(state: StationState, rules: StationRules): Set<string> {
  const problems = new Set<string>()
  let before: Pick<StationState, 'buildings' | 'waitingBuilds'> = { ...state, waitingBuilds: [] }
  for (const job of state.waitingBuilds) {
    const definition = rules.construction.get(job.buildingType)
    const levelBefore = plannedBuildingLevels(before).get(job.buildingType) ?? 0
    if (definition !== undefined && levelBefore !== job.level - 1) {
      problems.add(`${job.id}:level`)
    }
    for (const blocker of definition ? queuedJobBlockers(before, job, definition, rules) : []) {
      problems.add(`${job.id}:${JSON.stringify(blocker)}`)
    }
    before = { ...before, waitingBuilds: [...before.waitingBuilds, job] }
  }
  return problems
}

/**
 * Starts the first waiting job when none runs. A job whose building the config no longer has is
 * dropped.
 */
export function startNextConstruction(
  state: StationState,
  at: number,
  rules: Pick<StationRules, 'construction' | 'vip'>,
): StationState {
  if (isConstructionRunning(state)) {
    return state
  }
  const [job, ...waitingBuilds] = state.waitingBuilds
  if (job === undefined) {
    return state
  }
  const definition = rules.construction.get(job.buildingType)
  const popped = { ...state, waitingBuilds }
  return definition === undefined
    ? startNextConstruction(popped, at, rules)
    : startConstruction(popped, at, job, definition, rules).state
}
