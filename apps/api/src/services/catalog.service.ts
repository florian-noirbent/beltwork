import type {
  CatalogBlueprint,
  CatalogBlueprintLine,
  CatalogBuilding,
  CatalogResource,
  CatalogResponse,
} from '@beltwork/contracts'
import type { GameCatalog } from '@beltwork/game-config'

/**
 * The read model behind `GET /v1/catalog`: the part of the game config that clients display or
 * check before a command. A projection, not a copy of the config files: a field joins the response
 * when a client needs it.
 */

type CatalogResourceSource = GameCatalog['config']['resources']['resources'][number]
type CatalogBuildingSource = GameCatalog['config']['buildings']['buildings'][number]
type CatalogBlueprintSource = GameCatalog['config']['blueprints']['blueprints'][number]
type CatalogBlueprintLineSource = CatalogBlueprintSource['inputs'][number]

function toCatalogResource(resource: CatalogResourceSource): CatalogResource {
  return {
    id: resource.id,
    name: resource.name,
    icon: resource.icon,
    tags: [...resource.tags],
  }
}

function toCatalogBuilding(building: CatalogBuildingSource): CatalogBuilding {
  return {
    id: building.id,
    name: building.name,
    icon: building.icon,
    description: building.description,
    max_level: building.max_level,
    enabled: building.enabled,
  }
}

function toCatalogBlueprintLine(line: CatalogBlueprintLineSource): CatalogBlueprintLine {
  return { resource_id: line.resource_id, amount: line.amount }
}

function toCatalogBlueprint(blueprint: CatalogBlueprintSource): CatalogBlueprint {
  return {
    id: blueprint.id,
    name: blueprint.name,
    icon: blueprint.icon,
    description: blueprint.description,
    building_id: blueprint.building_id,
    min_building_level: blueprint.unlock_prereqs.building_level_min,
    inputs: blueprint.inputs.map(toCatalogBlueprintLine),
    outputs: blueprint.outputs.map(toCatalogBlueprintLine),
    base_duration_sec: blueprint.base_duration_sec,
  }
}

/** The catalog is immutable, so callers build the body once. */
export function toCatalogResponse(catalog: GameCatalog): CatalogResponse {
  return {
    resources: catalog.config.resources.resources.map(toCatalogResource),
    buildings: catalog.config.buildings.buildings.map(toCatalogBuilding),
    blueprints: catalog.config.blueprints.blueprints.map(toCatalogBlueprint),
    max_batch_cycles: catalog.config.blueprints.global_rules.max_batch_cycles,
    default_price_tolerance_permille: catalog.config.hubs.default_price_tolerance_permille,
  }
}
