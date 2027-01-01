import { GAME_CONFIG_FILES, type GameConfig } from '../files.js'
import type { GameConfigIssue } from '../issues.js'
import type { BuildingDefinition, LevelScaling } from '../schemas/buildings.js'

/**
 * A cross-file (or cross-section) consistency check on a schema-valid config.
 *
 * Rules only read the config and return issues. They never throw, so every rule runs and all
 * problems are reported together.
 */
export type ReferenceRule = {
  /** Stable name, used in tests and docs. */
  name: string
  /** One sentence that says what the rule enforces. */
  description: string
  check: (config: GameConfig) => GameConfigIssue[]
}

export const FILE = {
  resources: GAME_CONFIG_FILES.resources.fileName,
  buildings: GAME_CONFIG_FILES.buildings.fileName,
  blueprints: GAME_CONFIG_FILES.blueprints.fileName,
  asteroids: GAME_CONFIG_FILES.asteroids.fileName,
  map: GAME_CONFIG_FILES.map.fileName,
  hubs: GAME_CONFIG_FILES.hubs.fileName,
  contracts: GAME_CONFIG_FILES.contracts.fileName,
  newStation: GAME_CONFIG_FILES.newStation.fileName,
  objectives: GAME_CONFIG_FILES.objectives.fileName,
  shop: GAME_CONFIG_FILES.shop.fileName,
  help: GAME_CONFIG_FILES.help.fileName,
  bots: GAME_CONFIG_FILES.bots.fileName,
  gameAssets: GAME_CONFIG_FILES.gameAssets.fileName,
  pageAssets: GAME_CONFIG_FILES.pageAssets.fileName,
} as const

/** Ids that a reference may point at, with a readable name for messages. */
export class IdSet {
  private readonly ids: ReadonlySet<string>
  private readonly label: string
  private readonly sourceFile: string

  constructor(label: string, sourceFile: string, ids: Iterable<string>) {
    this.label = label
    this.sourceFile = sourceFile
    this.ids = new Set(ids)
  }

  /** Checks a reference: one issue at `path` of `file` when `id` is not in the set, else none. */
  check(id: string, file: string, path: readonly PropertyKey[]): GameConfigIssue[] {
    if (this.ids.has(id)) {
      return []
    }
    const known = [...this.ids].sort().join(', ')
    const message = `unknown ${this.label} "${id}" (not defined in ${this.sourceFile}; known: ${known})`
    return [{ file, path, message }]
  }

  /** Checks every key of a map, with the key as the last path segment of its issue. */
  checkKeys(
    map: Readonly<Record<string, unknown>>,
    file: string,
    path: readonly PropertyKey[],
  ): GameConfigIssue[] {
    return Object.keys(map).flatMap((id) => this.check(id, file, [...path, id]))
  }
}

export function resourceIds(config: GameConfig): IdSet {
  return new IdSet(
    'resource',
    FILE.resources,
    config.resources.resources.map((resource) => resource.id),
  )
}

export function buildingIds(config: GameConfig): IdSet {
  return new IdSet(
    'building',
    FILE.buildings,
    config.buildings.buildings.map((building) => building.id),
  )
}

export function buildingsById(config: GameConfig): Map<string, BuildingDefinition> {
  return new Map(config.buildings.buildings.map((building) => [building.id, building]))
}

/** The buildings that run at least one blueprint. */
export function factoryIds(config: GameConfig): Set<string> {
  return new Set(config.blueprints.blueprints.map((blueprint) => blueprint.building_id))
}

/** The buildings with `operational_rules.freighter`. A valid config has one, the Trade Dock. */
export function freighterBuildings(config: GameConfig) {
  return config.buildings.buildings.flatMap((building, index) => {
    const freighter = building.operational_rules?.freighter
    return freighter === undefined ? [] : [{ building, index, freighter }]
  })
}

/** The buildings whose `level_scaling` has `stat`, with that entry. */
export function buildingsScaling(
  config: GameConfig,
  stat: string,
): { building: BuildingDefinition; index: number; scaling: LevelScaling }[] {
  return config.buildings.buildings.flatMap((building, index) => {
    const scaling = building.level_scaling.find((entry) => entry.stat === stat)
    return scaling === undefined ? [] : [{ building, index, scaling }]
  })
}

/**
 * The value of a `level_scaling` entry at a level. Every form is monotonic in the level. This is a
 * copy of the domain's `evaluateStat`, which may import only types from this package (ADR-0002).
 */
export function statAtLevel(scaling: LevelScaling, level: number): number {
  const levelsAboveFirst = level - 1
  if ('per_level_multiplier' in scaling) {
    return scaling.base * scaling.per_level_multiplier ** levelsAboveFirst
  }
  if ('per_level_add' in scaling) {
    const growths = (levelsAboveFirst * (levelsAboveFirst - 1)) / 2
    return (
      scaling.base +
      scaling.per_level_add * levelsAboveFirst +
      (scaling.per_level_add_growth ?? 0) * growths
    )
  }
  const everyLevels = scaling.per_level_add_every_n_levels
  const firstAddLevel = scaling.first_add_level ?? everyLevels + 1
  // A first addition later than one period would give a negative count before it.
  const additions = Math.max(0, Math.floor((level - firstAddLevel) / everyLevels) + 1)
  return scaling.base + scaling.add_value * additions
}

/** An issue at `path` inside the building at `index` of `buildings.json`. */
export function buildingIssue(
  index: number,
  path: readonly PropertyKey[],
  message: string,
): GameConfigIssue {
  return { file: FILE.buildings, path: ['buildings', index, ...path], message }
}
