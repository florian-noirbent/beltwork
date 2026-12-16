import type {
  CatalogResponse,
  HubsResponse,
  MapSnapshotResponse,
  StationSnapshotResponse,
} from '@beltwork/contracts'
import { stationSlotLayout } from '../../apps/web/src/pages/station/slotLayout'

/** A list of whole amounts of resources, as costs and inventories are given. */
type ResourceLines = ReadonlyArray<{ resource_key: string; amount: number }>

/** Units of a resource the station holds. */
export function unitsHeld(station: StationSnapshotResponse, resourceId: string): number {
  return station.inventory.find((line) => line.resource_key === resourceId)?.amount ?? 0
}

/** Whether a building of the type stands at level 1 or more and is not under construction. */
export function isBuilt(station: StationSnapshotResponse, buildingType: string): boolean {
  return station.buildings.some(
    (building) =>
      building.building_type === buildingType &&
      building.level >= 1 &&
      building.status !== 'constructing',
  )
}

/**
 * Gives each building type its own free slot of the station, in slot order: the first type gets
 * the first slot no building occupies, and so on.
 *
 * @param buildingTypes The building types to place.
 * @returns The slot of each type.
 * @throws Error when the station has fewer free slots than types.
 */
export function assignFreeSlots<const BuildingType extends string>(
  station: StationSnapshotResponse,
  buildingTypes: readonly BuildingType[],
): Record<BuildingType, number> {
  const taken = new Set(station.buildings.map((building) => building.slot_index))
  const free = stationSlotLayout.map((slot) => slot.slotIndex).filter((slot) => !taken.has(slot))
  if (free.length < buildingTypes.length) {
    throw new Error(`the station has ${free.length} free slots, not ${buildingTypes.length}`)
  }
  return Object.fromEntries(
    buildingTypes.map((buildingType, index) => [buildingType, free[index]]),
  ) as Record<BuildingType, number>
}

/** The construction cost of a building type the station may still build. */
export function constructionCost(
  station: StationSnapshotResponse,
  buildingType: string,
): ResourceLines {
  const buildable = station.buildable_buildings.find((building) => building.id === buildingType)
  if (buildable === undefined) {
    throw new Error(`the station cannot build a ${buildingType}`)
  }
  return buildable.cost
}

/** The sum of several lists of resources. */
export function totalOf(...lists: ResourceLines[]): ResourceLines {
  const totals = new Map<string, number>()
  for (const line of lists.flat()) {
    totals.set(line.resource_key, (totals.get(line.resource_key) ?? 0) + line.amount)
  }
  return [...totals].map(([resource_key, amount]) => ({ resource_key, amount }))
}

/** Whether the station holds every amount of the list. */
export function holds(station: StationSnapshotResponse, needed: ResourceLines): boolean {
  return needed.every((line) => unitsHeld(station, line.resource_key) >= line.amount)
}

/** The inputs of one cycle of a blueprint, as resource lines. */
export function cycleInputs(catalog: CatalogResponse, blueprintId: string): ResourceLines {
  return blueprintOf(catalog, blueprintId).inputs.map((line) => ({
    resource_key: line.resource_id,
    amount: line.amount,
  }))
}

/** A blueprint of the catalog. */
export function blueprintOf(
  catalog: CatalogResponse,
  blueprintId: string,
): CatalogResponse['blueprints'][number] {
  const blueprint = catalog.blueprints.find((candidate) => candidate.id === blueprintId)
  if (blueprint === undefined) {
    throw new Error(`the catalog has no blueprint ${blueprintId}`)
  }
  return blueprint
}

/** The display name of a building type or a resource. */
export function nameOf(catalog: CatalogResponse, id: string): string {
  const entry = [...catalog.buildings, ...catalog.resources].find(
    (candidate) => candidate.id === id,
  )
  if (entry === undefined) {
    throw new Error(`the catalog has no building or resource ${id}`)
  }
  return entry.name
}

/** The asteroid within the station's scan range that lies closest to the station. */
export function nearestAsteroidInScanRange(
  map: MapSnapshotResponse,
  station: { x: number; y: number },
): MapSnapshotResponse['asteroids'][number] {
  const distance = (asteroid: { x: number; y: number }) =>
    Math.hypot(asteroid.x - station.x, asteroid.y - station.y)
  const [nearest] = map.asteroids
    .filter((asteroid) => asteroid.in_scan_range)
    .sort((a, b) => distance(a) - distance(b))
  if (nearest === undefined) {
    throw new Error('no asteroid lies within the scan range of the station')
  }
  return nearest
}

/**
 * The first hub of the market that can still buy the units of a resource.
 *
 * @param resourceId The resource to sell.
 * @param units Units to sell in one trip.
 * @throws Error when no hub buys that many units of the resource.
 */
export function hubBuying(
  market: HubsResponse,
  resourceId: string,
  units: number,
): HubsResponse['hubs'][number] {
  const hub = market.hubs.find((candidate) =>
    candidate.commodities.some(
      (commodity) =>
        commodity.resource_id === resourceId &&
        commodity.hub_buys &&
        commodity.max_sale_units >= units,
    ),
  )
  if (hub === undefined) {
    throw new Error(`no hub buys ${units} units of ${resourceId}`)
  }
  return hub
}
