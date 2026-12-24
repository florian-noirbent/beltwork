import {
  GAME_CONFIG_FILES,
  GAME_CONFIG_KEYS,
  type GameConfig,
  type GameConfigKey,
  type RawGameConfig,
} from './files.js'
import type { z } from 'zod'
import { formatIssuePath, GameConfigError, type GameConfigIssue } from './issues.js'
import { checkReferences, REFERENCE_RULES } from './references.js'
import type { ReferenceRule } from './rules/shared.js'
import type { AsteroidTemplate } from './schemas/asteroids.js'
import type { BlueprintDefinition } from './schemas/blueprints.js'
import type { botStrategySchema } from './schemas/bots.js'
import type { BuildingDefinition } from './schemas/buildings.js'
import type { HubDefinition } from './schemas/hubs.js'
import type { ResourceDefinition } from './schemas/resources.js'

/**
 * Recursively read-only view of a value. The catalog is also read-only at run time: its data is
 * deeply frozen and its id indexes have no mutating methods.
 */
export type DeepReadonly<T> = T extends (...args: never[]) => unknown
  ? T
  : T extends ReadonlyArray<infer Item>
    ? ReadonlyArray<DeepReadonly<Item>>
    : T extends object
      ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
      : T

/** What a bot wants in one session: a default of the config, or the answer of its model. */
export type BotStrategy = DeepReadonly<z.infer<typeof botStrategySchema>>

/**
 * The validated game config, as one immutable value.
 *
 * Build it once at process start with `loadGameCatalog` (from `@beltwork/game-config/loader`) or
 * {@link parseGameCatalog}, then pass it to the code that needs it. It holds data only: no game
 * rule is computed here.
 */
export type GameCatalog = {
  /** Every config file, as validated, keyed like {@link GAME_CONFIG_FILES}. */
  readonly config: DeepReadonly<GameConfig>
  readonly resourcesById: ReadonlyMap<string, DeepReadonly<ResourceDefinition>>
  readonly buildingsById: ReadonlyMap<string, DeepReadonly<BuildingDefinition>>
  readonly blueprintsById: ReadonlyMap<string, DeepReadonly<BlueprintDefinition>>
  readonly asteroidTemplatesById: ReadonlyMap<string, DeepReadonly<AsteroidTemplate>>
  /** Hubs of `hubs.json`. Apply the file's defaults with `resolveHubCommodityPricing`. */
  readonly hubsById: ReadonlyMap<string, DeepReadonly<HubDefinition>>
}

export type GameCatalogResult =
  { success: true; catalog: GameCatalog } | { success: false; issues: GameConfigIssue[] }

export type ParseGameCatalogOptions = {
  /** Reference rules to run after the schemas. Defaults to every rule. */
  rules?: readonly ReferenceRule[]
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const child of Object.values(value)) {
      deepFreeze(child)
    }
  }
  return value
}

/**
 * A `ReadonlyMap` that cannot be changed at run time either: it has no `set`, `delete` or `clear`,
 * and its entries sit in a private field. `Object.freeze` cannot do this for a plain `Map`, whose
 * entries are not properties.
 */
class ReadonlyIndex<V> implements ReadonlyMap<string, V> {
  readonly #entries: Map<string, V>

  constructor(entries: Iterable<readonly [string, V]>) {
    this.#entries = new Map(entries)
    Object.freeze(this)
  }

  get size(): number {
    return this.#entries.size
  }

  get(key: string): V | undefined {
    return this.#entries.get(key)
  }

  has(key: string): boolean {
    return this.#entries.has(key)
  }

  forEach(
    callback: (value: V, key: string, map: ReadonlyMap<string, V>) => void,
    thisArg?: unknown,
  ): void {
    this.#entries.forEach((value, key) => callback.call(thisArg, value, key, this))
  }

  entries(): MapIterator<[string, V]> {
    return this.#entries.entries()
  }

  keys(): MapIterator<string> {
    return this.#entries.keys()
  }

  values(): MapIterator<V> {
    return this.#entries.values()
  }

  [Symbol.iterator](): MapIterator<[string, V]> {
    return this.#entries[Symbol.iterator]()
  }
}
Object.freeze(ReadonlyIndex.prototype)

function indexById<T extends { readonly id: string }>(items: readonly T[]): ReadonlyMap<string, T> {
  return new ReadonlyIndex(items.map((item) => [item.id, item] as const))
}

/**
 * Turns a Zod issue into one readable message. A union that matched no branch lists what each
 * branch rejected, instead of Zod's bare "Invalid input".
 */
function describeZodIssue(issue: z.core.$ZodIssue): string {
  if (issue.code !== 'invalid_union' || issue.errors.length === 0) {
    return issue.message
  }
  const forms = issue.errors.map((branchIssues, index) => {
    const reasons = branchIssues.map((branchIssue) => {
      const where = branchIssue.path.length === 0 ? '' : `${formatIssuePath(branchIssue.path)}: `
      return `${where}${describeZodIssue(branchIssue)}`
    })
    return `(form ${index + 1}) ${reasons.join('; ')}`
  })
  return `matches none of the ${issue.errors.length} allowed forms: ${forms.join(' ')}`
}

/**
 * Validates each given file against its schema. Files absent from `raw` are skipped, so a caller
 * that could not read some files can still report the schema issues of the others.
 *
 * @param raw Parsed JSON of the files to check, keyed like {@link GAME_CONFIG_FILES}.
 * @returns The validated files, and the issues of every file that failed.
 */
export function validateConfigFiles(raw: Partial<RawGameConfig>): {
  config: Partial<GameConfig>
  issues: GameConfigIssue[]
} {
  const issues: GameConfigIssue[] = []
  const config: Partial<Record<GameConfigKey, unknown>> = {}
  for (const key of GAME_CONFIG_KEYS) {
    if (!(key in raw)) {
      continue
    }
    const { fileName, schema } = GAME_CONFIG_FILES[key]
    const result = schema.safeParse(raw[key])
    if (result.success) {
      config[key] = result.data
    } else {
      issues.push(
        ...result.error.issues.map((issue) => ({
          file: fileName,
          path: issue.path,
          message: describeZodIssue(issue),
        })),
      )
    }
  }
  // Each entry passed the schema of its own key.
  return { config: config as Partial<GameConfig>, issues }
}

/**
 * Validates raw config files and builds the catalog, without throwing.
 *
 * Schemas run first, on every file. Reference rules run only when all schemas pass, because they
 * rely on the shapes the schemas guarantee.
 *
 * @param raw Parsed JSON of every config file.
 * @param options Optional reference rule override, for tests.
 * @returns The catalog, or every issue found.
 */
export function safeParseGameCatalog(
  raw: RawGameConfig,
  options: ParseGameCatalogOptions = {},
): GameCatalogResult {
  const validated = validateConfigFiles(raw)
  if (validated.issues.length > 0) {
    return { success: false, issues: validated.issues }
  }
  // `raw` holds every key and each passed its schema, so the config is complete.
  const complete = validated.config as GameConfig
  const referenceIssues = checkReferences(complete, options.rules ?? REFERENCE_RULES)
  if (referenceIssues.length > 0) {
    return { success: false, issues: referenceIssues }
  }

  const config: DeepReadonly<GameConfig> = deepFreeze(complete)
  const catalog: GameCatalog = {
    config,
    resourcesById: indexById(config.resources.resources),
    buildingsById: indexById(config.buildings.buildings),
    blueprintsById: indexById(config.blueprints.blueprints),
    asteroidTemplatesById: indexById(config.asteroids.asteroid_templates),
    hubsById: indexById(config.hubs.hubs),
  }
  return { success: true, catalog: Object.freeze(catalog) }
}

/**
 * Validates raw config files and builds the catalog.
 *
 * @param raw Parsed JSON of every config file.
 * @param options Optional reference rule override, for tests.
 * @returns The immutable catalog.
 * @throws GameConfigError listing every issue when the config is invalid.
 */
export function parseGameCatalog(
  raw: RawGameConfig,
  options: ParseGameCatalogOptions = {},
): GameCatalog {
  const result = safeParseGameCatalog(raw, options)
  if (!result.success) {
    throw new GameConfigError(result.issues)
  }
  return result.catalog
}
