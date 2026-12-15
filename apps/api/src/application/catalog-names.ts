import type { GameCatalog } from '@beltwork/game-config'

/**
 * Display name of a building type for journal text.
 *
 * @param catalog Game catalog.
 * @param buildingType Building id stored on the station building.
 * @returns The configured name, or the id itself for a type that is not in the config.
 */
export function resolveBuildingDisplayName(catalog: GameCatalog, buildingType: string): string {
  return catalog.buildingsById.get(buildingType)?.name ?? buildingType
}

/**
 * Display name of a resource for journal text.
 *
 * @param catalog Game catalog.
 * @param resourceKey Resource id stored in inventory.
 * @returns The configured name, or the id itself for a resource that is not in the config.
 */
export function resolveResourceDisplayName(catalog: GameCatalog, resourceKey: string): string {
  return catalog.resourcesById.get(resourceKey)?.name ?? resourceKey
}
