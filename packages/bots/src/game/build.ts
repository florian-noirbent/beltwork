import { allowedFactoryLevel, constructionCost, unmetPrerequisites } from '@beltwork/domain'
import type { BotProfileConfig, BotStrategy } from '@beltwork/game-config'
import { permille, unitsOf, type Units } from './units.js'
import type { GameRules, StationLack } from './rules.js'
import { reservedUnits } from './needs.js'
import { buildingOf, inventoryOf, plannedLevels, type GameView } from './view.js'
import { volumeCm3 } from './volume.js'

interface WantedLevel {
  readonly building: string
  readonly level: number
  readonly reason: string
}

export interface BuildStep {
  readonly building: string
  readonly level: number
  /** `null` to place it. */
  readonly buildingId: string | null
  readonly cost: Units
  readonly reason: string
}

/**
 * In order: what holds the station back now, the strategy, the default plan of the archetype, then
 * one more level of every building of that plan, so that a station never stops growing.
 */
export function wantedLevels(
  view: GameView,
  rules: GameRules,
  strategy: BotStrategy,
  fallback: BotStrategy,
  lacks: ReadonlySet<StationLack>,
): WantedLevel[] {
  const levels = plannedLevels(view)
  const oneMore = (building: string, reason: string): WantedLevel => ({
    building,
    level: unitsOf(levels, building) + 1,
    reason,
  })
  const planned = (list: BotStrategy['build'], reason: string): WantedLevel[] =>
    list.map(({ building, level }) => ({ building, level, reason }))
  const growth = [...new Set(fallback.build.map(({ building }) => building))]
    .map((building) => oneMore(building, 'default plan done: raise the lowest building'))
    .sort((left, right) => left.level - right.level)
  return [
    ...[...stationLacks(view, rules), ...lacks].flatMap((lack) => {
      const building = rules.remedies[lack]
      return building === null ? [] : [oneMore(building, `the station lacks ${lack}`)]
    }),
    ...planned(strategy.build, 'strategy build list'),
    ...planned(fallback.build, 'default plan'),
    ...growth,
  ]
}

function stationLacks(view: GameView, rules: GameRules): StationLack[] {
  const { efficiency_permille, slowdown_reason } = view.station.status
  if (efficiency_permille >= rules.play.low_efficiency_permille) {
    return []
  }
  if (slowdown_reason === 'low_power') {
    return ['power']
  }
  return slowdown_reason === 'too_hot' ? ['cooling'] : []
}

/**
 * The first wanted level that is not reached, or what it requires first. A level that a running
 * construction reaches counts as reached.
 */
export function nextBuildStep(
  view: GameView,
  rules: GameRules,
  profile: BotProfileConfig,
  wanted: readonly WantedLevel[],
): BuildStep | null {
  const levels = plannedLevels(view)
  for (const want of wanted) {
    if (unitsOf(levels, want.building) >= want.level) {
      continue
    }
    const step = stepTowards(view, rules, profile, levels, want.building, want.reason, new Set())
    if (step !== null) {
      return step
    }
  }
  return null
}

function stepTowards(
  view: GameView,
  rules: GameRules,
  profile: BotProfileConfig,
  levels: Units,
  building: string,
  reason: string,
  above: ReadonlySet<string>,
): BuildStep | null {
  const definition = rules.catalog.buildingsById.get(building)
  const level = unitsOf(levels, building) + 1
  if (
    definition === undefined ||
    !definition.enabled ||
    level > definition.max_level ||
    above.has(building)
  ) {
    return null
  }
  const required = unmetPrerequisites(definition.unlock_prereqs.buildings_required, levels)[0]
    ?.buildingId
  const gated =
    rules.station.factoryBuildings.has(building) &&
    allowedFactoryLevel(levels, rules.station.lifeSupport.gateScaling) < level
  const first = required ?? (gated ? rules.remedies.factory_level : undefined)
  if (first !== undefined) {
    return first === null
      ? null
      : stepTowards(
          view,
          rules,
          profile,
          levels,
          first,
          `${reason}, required by ${building}`,
          new Set([...above, building]),
        )
  }
  const step: BuildStep = {
    building,
    level,
    buildingId: buildingOf(view, building)?.id ?? null,
    cost: new Map(Object.entries(constructionCost(definition, level))),
    reason,
  }
  const { storage } = rules.remedies
  if (storage === null || storage === building || hasRoomFor(view, rules, profile, step)) {
    return step
  }
  const room = stepTowards(
    view,
    rules,
    profile,
    levels,
    storage,
    `${reason}, room for the cost of ${building}`,
    new Set([...above, building]),
  )
  // Storage at its last level: the cost has to do with the room there is.
  return room ?? step
}

/** The cost and the water reserve fit below the storage share at which the bot stops mining. */
function hasRoomFor(
  view: GameView,
  rules: GameRules,
  profile: BotProfileConfig,
  step: BuildStep,
): boolean {
  const share =
    volumeCm3(rules, reservedUnits(profile, step)) / view.station.status.storage.capacity_cm3
  return !isStorageHigh(share, profile.storage_high_permille)
}

export function missingForStep(view: GameView, step: BuildStep): Units {
  const held = inventoryOf(view)
  return new Map(
    [...step.cost]
      .map(([resource, units]): [string, number] => [resource, units - unitsOf(held, resource)])
      .filter(([, units]) => units > 0),
  )
}

export function isStorageHigh(share: number, highPermille: number): boolean {
  return share >= permille(highPermille)
}
