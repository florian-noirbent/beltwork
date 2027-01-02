import type { GameCatalog } from '@beltwork/game-config'
import {
  resolveBlueprintDisplayName,
  resolveBuildingDisplayName,
  resolveHubDisplayName,
  resolveProductDisplayName,
  resolveResourceDisplayName,
} from './catalog-names.js'

/** For each id in the metadata of a journal entry: the field of its name, and where to look. */
const NAMES_BY_ID_FIELD: ReadonlyMap<
  string,
  readonly [field: string, resolve: (catalog: GameCatalog, id: string) => string]
> = new Map([
  ['resource_key', ['resource_name', resolveResourceDisplayName]],
  ['building_type', ['building_name', resolveBuildingDisplayName]],
  ['blueprint_id', ['blueprint_name', resolveBlueprintDisplayName]],
  ['hub_id', ['hub_name', resolveHubDisplayName]],
  ['deal_id', ['deal_name', resolveProductDisplayName]],
])

/**
 * The metadata of a journal entry with the names of the ids in it, at any depth, so that a client
 * writes the entry in its own words without a copy of the game config.
 */
export function nameJournalMetadata(
  metadata: unknown,
  catalog: GameCatalog,
): Record<string, unknown> {
  return isRecord(metadata) ? nameRecord(metadata, catalog) : {}
}

function nameRecord(record: Record<string, unknown>, catalog: GameCatalog) {
  const named: Record<string, unknown> = {}
  for (const [field, value] of Object.entries(record)) {
    named[field] = nameValue(value, catalog)
    const name = NAMES_BY_ID_FIELD.get(field)
    if (name !== undefined && typeof value === 'string') {
      const [nameField, resolve] = name
      const resolved = resolve(catalog, value)
      // The resolvers answer the id of something that left the game. The stored description names it.
      if (resolved !== value) {
        named[nameField] = resolved
      }
    }
  }
  return named
}

function nameValue(value: unknown, catalog: GameCatalog): unknown {
  if (Array.isArray(value)) {
    return value.map((entry) => nameValue(entry, catalog))
  }
  return isRecord(value) ? nameRecord(value, catalog) : value
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
