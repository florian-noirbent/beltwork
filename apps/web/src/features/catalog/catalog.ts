import type { CatalogResponse } from '@beltwork/contracts'
import { gameText } from '../../i18n/gameText'
import {
  buildingIconScale,
  getBuildingIcon,
  getIconPath,
  iconFallbackPaths,
  type IconFamily,
} from '../station/iconPaths'

/**
 * The game catalog as the web app reads it. The lookups never fail: an id the catalog does not list
 * gets its id as name and the fallback icon of its family. Its texts are in the language of the page.
 */

type CatalogResourceEntry = {
  id: string
  name: string
  iconPath: string
  tags: readonly string[]
}

type CatalogBuildingEntry = {
  id: string
  name: string
  icon: string
  iconPath: string
  description: string
  maxLevel: number
  enabled: boolean
}

export type CatalogRecipeLine = {
  resourceId: string
  amount: number
}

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

type NamedEntry = {
  id: string
  name: string
  iconPath: string
}

type CatalogSection<Entry extends NamedEntry> = {
  /** In the order of the config file. */
  readonly all: readonly Entry[]
  get(id: string): Entry | undefined
  name(id: string): string
  iconPath(id: string): string
}

export type Catalog = {
  readonly resources: CatalogSection<CatalogResourceEntry>
  readonly buildings: CatalogSection<CatalogBuildingEntry>
  readonly blueprints: CatalogSection<CatalogBlueprintEntry>
  /** Of a batch production order. */
  readonly maxBatchCycles: number
  /** In thousandths. The trip builder starts each trade line with it. */
  readonly defaultPriceTolerancePermille: number
}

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

export function createCatalog(response: CatalogResponse): Catalog {
  const toRecipeLine = (line: CatalogResponse['blueprints'][number]['inputs'][number]) => ({
    resourceId: line.resource_id,
    amount: line.amount,
  })

  return {
    resources: createSection(
      response.resources.map((resource) => ({
        id: resource.id,
        name: gameText(resource.name),
        iconPath: getIconPath('resource', resource.icon),
        tags: resource.tags,
      })),
      'resource',
    ),
    buildings: createSection(
      response.buildings.map((building) => ({
        id: building.id,
        name: gameText(building.name),
        icon: building.icon,
        iconPath: getIconPath('building', building.icon),
        description: gameText(building.description),
        maxLevel: building.max_level,
        enabled: building.enabled,
      })),
      'building',
    ),
    blueprints: createSection(
      response.blueprints.map((blueprint) => ({
        id: blueprint.id,
        name: gameText(blueprint.name),
        iconPath: getIconPath('blueprint', blueprint.icon),
        description: gameText(blueprint.description),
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

/** The icon and the scale to draw it at on its pad. */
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
