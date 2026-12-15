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

/**
 * Display name of a blueprint for journal text.
 *
 * @param catalog Game catalog.
 * @param blueprintId Blueprint id stored on a factory job.
 * @returns The configured name, or the id itself for a blueprint that is not in the config any more.
 */
export function resolveBlueprintDisplayName(catalog: GameCatalog, blueprintId: string): string {
  return catalog.blueprintsById.get(blueprintId)?.name ?? blueprintId
}

/**
 * Display name of a hub for journal text.
 *
 * @param catalog Game catalog.
 * @param hubId Hub id stored on a trade trip.
 * @returns The configured name, or the id itself for a hub that is not in the config any more.
 */
export function resolveHubDisplayName(catalog: GameCatalog, hubId: string): string {
  return catalog.hubsById.get(hubId)?.name ?? hubId
}

/**
 * Formats resource amounts as `Name xAmount` segments, sorted by name, skipping empty amounts.
 *
 * @param catalog Game catalog, for display names.
 * @param resources Pairs of resource id and amount.
 * @returns Comma-separated list, such as `Metals x12, Water x3`.
 */
export function formatJournalResourceList(
  catalog: GameCatalog,
  resources: Iterable<readonly [string, number]>,
): string {
  const segments = [...resources]
    .filter(([, amount]) => amount > 0)
    .map(([resourceKey, amount]) => ({
      resourceKey,
      resourceName: resolveResourceDisplayName(catalog, resourceKey),
      amount,
    }))
    .sort((left, right) => {
      const nameCompare = left.resourceName.localeCompare(right.resourceName)
      if (nameCompare !== 0) {
        return nameCompare
      }

      return left.resourceKey.localeCompare(right.resourceKey)
    })
    .map((resource) => `${resource.resourceName} x${resource.amount}`)

  return segments.join(', ')
}
