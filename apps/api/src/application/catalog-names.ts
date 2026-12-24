import type { GameCatalog } from '@beltwork/game-config'

export function resolveBuildingDisplayName(catalog: GameCatalog, buildingType: string): string {
  return catalog.buildingsById.get(buildingType)?.name ?? buildingType
}

export function resolveResourceDisplayName(catalog: GameCatalog, resourceKey: string): string {
  return catalog.resourcesById.get(resourceKey)?.name ?? resourceKey
}

export function resolveBlueprintDisplayName(catalog: GameCatalog, blueprintId: string): string {
  return catalog.blueprintsById.get(blueprintId)?.name ?? blueprintId
}

export function resolveHubDisplayName(catalog: GameCatalog, hubId: string): string {
  return catalog.hubsById.get(hubId)?.name ?? hubId
}

/** `Name xAmount`, sorted by name, without empty amounts. */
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
