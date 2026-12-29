import type {
  CatalogResponse,
  HubsResponse,
  MapSnapshotResponse,
  StationSnapshotResponse,
} from '@beltwork/contracts'
import { driftAt } from '../../packages/domain/src/map/drift'
import { stationSlotLayout } from '../../apps/web/src/pages/station/slotLayout'

/** As costs and inventories are given. */
export type ResourceLines = ReadonlyArray<{ resource_key: string; amount: number }>

export function unitsHeld(station: StationSnapshotResponse, resourceId: string): number {
  return station.inventory.find((line) => line.resource_key === resourceId)?.amount ?? 0
}

/** At level 1 or more and not under construction. */
export function isBuilt(station: StationSnapshotResponse, buildingType: string): boolean {
  return station.buildings.some(
    (building) =>
      building.building_type === buildingType &&
      building.level >= 1 &&
      building.status !== 'constructing',
  )
}

/** In slot order: the first type gets the first slot no building occupies, and so on. */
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

export function totalOf(...lists: ResourceLines[]): ResourceLines {
  const totals = new Map<string, number>()
  for (const line of lists.flat()) {
    totals.set(line.resource_key, (totals.get(line.resource_key) ?? 0) + line.amount)
  }
  return [...totals].map(([resource_key, amount]) => ({ resource_key, amount }))
}

export function holds(station: StationSnapshotResponse, needed: ResourceLines): boolean {
  return needed.every((line) => unitsHeld(station, line.resource_key) >= line.amount)
}

/** The resource with the most units above what is needed, and how many. */
export function largestSurplus(
  station: StationSnapshotResponse,
  needed: ResourceLines,
): { resourceId: string; units: number } {
  const [largest] = station.inventory
    .map(({ resource_key, amount }) => ({
      resourceId: resource_key,
      units: amount - (needed.find((line) => line.resource_key === resource_key)?.amount ?? 0),
    }))
    .sort((a, b) => b.units - a.units)
  if (largest === undefined || largest.units <= 0) {
    throw new Error('the station holds nothing above what is needed')
  }
  return largest
}

export function cycleInputs(catalog: CatalogResponse, blueprintId: string): ResourceLines {
  return blueprintOf(catalog, blueprintId).inputs.map((line) => ({
    resource_key: line.resource_id,
    amount: line.amount,
  }))
}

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

export function nameOf(catalog: CatalogResponse, id: string): string {
  const entry = [...catalog.buildings, ...catalog.resources].find(
    (candidate) => candidate.id === id,
  )
  if (entry === undefined) {
    throw new Error(`the catalog has no building or resource ${id}`)
  }
  return entry.name
}

type MapAsteroid = MapSnapshotResponse['asteroids'][number]

/** Where the browser draws a drifting asteroid now. */
export function asteroidPlace(
  asteroid: MapAsteroid,
  { min_x, max_x, min_y, max_y }: MapSnapshotResponse['world_bounds'],
): { x: number; y: number } {
  return driftAt(asteroid, asteroid.drift, Date.now() - Date.parse(asteroid.positioned_at), {
    minX: min_x,
    maxX: max_x,
    minY: min_y,
    maxY: max_y,
  })
}

/** The closest one to the station. */
export function nearestAsteroidInScanRange(
  map: MapSnapshotResponse,
  station: { x: number; y: number },
): MapAsteroid {
  const distance = (asteroid: MapAsteroid) => {
    const place = asteroidPlace(asteroid, map.world_bounds)
    return Math.hypot(place.x - station.x, place.y - station.y)
  }
  const range = map.scan_area?.range_units ?? 0
  const [nearest] = map.asteroids
    .filter((asteroid) => distance(asteroid) <= range)
    .sort((a, b) => distance(a) - distance(b))
  if (nearest === undefined) {
    throw new Error('no asteroid lies within the scan range of the station')
  }
  return nearest
}

/** The first hub that can still buy the units. */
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
