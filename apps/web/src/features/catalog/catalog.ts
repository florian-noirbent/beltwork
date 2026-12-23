import type { CatalogResponse } from '@beltwork/contracts'
import {
  buildingIconScale,
  getBuildingIcon,
  getIconPath,
  iconFallbackPaths,
  type IconFamily,
} from '../station/iconPaths'

/**
 * The game catalog as the web app reads it: the resources, building types and blueprints of
 * `GET /v1/catalog`, with each icon id turned into an image path, and lookups by id, the largest
 * batch of a production order and the default price tolerance of a trade line.
 *
 * The lookups never fail. An id the catalog does not list (an inventory line of a resource that a
 * later config removed, for example) gets its id as name and the fallback icon of its family, so a
 * stale id shows as itself instead of breaking the page.
 */

/** A resource of the catalog. */
export type CatalogResourceEntry = {
  id: string
  name: string
  iconPath: string
  tags: readonly string[]
}

/** A building type of the catalog. */
export type CatalogBuildingEntry = {
  id: string
  name: string
  /** The icon id, such as `bld_refinery`, from which `getBuildingIconPath` picks a level's look. */
  icon: string
  iconPath: string
  description: string
  maxLevel: number
  enabled: boolean
}

/** One input or output line of a blueprint. */
export type CatalogRecipeLine = {
  resourceId: string
  amount: number
}

/** A blueprint of the catalog. */
export type CatalogBlueprintEntry = {
  id: string
  name: string
  iconPath: string
  description: string
  buildingId: string
  minBuildingLevel: number
  inputs: readonly CatalogRecipeLine[]
  outputs: readonly CatalogRecipeLine[]
  baseDurationSec: number
}

/** What every kind of entry has: an id, a name and an icon. */
type NamedEntry = {
  id: string
  name: string
  iconPath: string
}

/** Lookups of one kind of entry, by id. */
export type CatalogSection<Entry extends NamedEntry> = {
  /** Every entry, in the order of the config file. */
  readonly all: readonly Entry[]
  /** The entry with this id, or `undefined` when the catalog does not list it. */
  get(id: string): Entry | undefined
  /** The display name of the entry, or the id itself when the catalog does not list it. */
  name(id: string): string
  /** The icon path of the entry, or the fallback icon of its family when it is not listed. */
  iconPath(id: string): string
}

/** The game catalog of the web app. */
export type Catalog = {
  readonly resources: CatalogSection<CatalogResourceEntry>
  readonly buildings: CatalogSection<CatalogBuildingEntry>
  readonly blueprints: CatalogSection<CatalogBlueprintEntry>
  /** The largest number of cycles a batch production order may ask for. */
  readonly maxBatchCycles: number
  /**
   * The price tolerance, in thousandths, that the trip builder of the market page starts each
   * trade line with (`default_price_tolerance_permille` of `gameconfig/hubs.json`).
   */
  readonly defaultPriceTolerancePermille: number
}

/**
 * Builds the lookups of one kind of entry.
 *
 * @param entries The entries, in config order.
 * @param family The icon family of the entries, for the fallback icon.
 * @returns The section.
 */
function createSection<Entry extends NamedEntry>(
  entries: readonly Entry[],
  family: IconFamily,
): CatalogSection<Entry> {
  const byId = new Map(entries.map((entry) => [entry.id, entry]))
  return {
    all: entries,
    get: (id) => byId.get(id),
    name: (id) => byId.get(id)?.name ?? id,
    iconPath: (id) => byId.get(id)?.iconPath ?? iconFallbackPaths[family],
  }
}

/**
 * Builds the web catalog from the `GET /v1/catalog` body.
 *
 * @param response The parsed body.
 * @returns The catalog, with icon paths and lookups by id.
 */
export function createCatalog(response: CatalogResponse): Catalog {
  const toRecipeLine = (line: CatalogResponse['blueprints'][number]['inputs'][number]) => ({
    resourceId: line.resource_id,
    amount: line.amount,
  })

  return {
    resources: createSection(
      response.resources.map((resource) => ({
        id: resource.id,
        name: resource.name,
        iconPath: getIconPath('resource', resource.icon),
        tags: resource.tags,
      })),
      'resource',
    ),
    buildings: createSection(
      response.buildings.map((building) => ({
        id: building.id,
        name: building.name,
        icon: building.icon,
        iconPath: getIconPath('building', building.icon),
        description: building.description,
        maxLevel: building.max_level,
        enabled: building.enabled,
      })),
      'building',
    ),
    blueprints: createSection(
      response.blueprints.map((blueprint) => ({
        id: blueprint.id,
        name: blueprint.name,
        iconPath: getIconPath('blueprint', blueprint.icon),
        description: blueprint.description,
        buildingId: blueprint.building_id,
        minBuildingLevel: blueprint.min_building_level,
        inputs: blueprint.inputs.map(toRecipeLine),
        outputs: blueprint.outputs.map(toRecipeLine),
        baseDurationSec: blueprint.base_duration_sec,
      })),
      'blueprint',
    ),
    maxBatchCycles: response.max_batch_cycles,
    defaultPriceTolerancePermille: response.default_price_tolerance_permille,
  }
}

/**
 * @param catalog The web catalog.
 * @param buildingId A building type id, such as `refinery`.
 * @param level The building's built level, 0 while it is under construction.
 * @returns The icon of the building at that level (`getBuildingIcon`) and the scale to draw it at
 *   on its pad (`buildingIconScale`), or the fallback building icon at full scale for a type the
 *   catalog does not list.
 */
export function buildingLevelIcon(
  catalog: Catalog,
  buildingId: string,
  level: number,
): { iconPath: string; iconScale: number } {
  const entry = catalog.buildings.get(buildingId)
  if (entry === undefined) {
    return { iconPath: catalog.buildings.iconPath(buildingId), iconScale: 1 }
  }
  const { iconPath, fromLevel } = getBuildingIcon(entry.icon, level)
  return { iconPath, iconScale: buildingIconScale(fromLevel, entry.maxLevel) }
}
