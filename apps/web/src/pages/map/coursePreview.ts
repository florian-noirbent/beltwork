import {
  courseEnd,
  distanceUnits,
  isInScanArea,
  parkingArea,
  stationKeptPlaces,
  stationParkingSpot,
} from '@beltwork/domain'
import type { MarketHub } from '../../features/market/marketModels'
import type {
  InventoryRow,
  MapCoordinates,
  MapSnapshot,
  MapStation,
  StationDrift,
} from '../../types/app'

const MS_PER_HOUR = 3_600_000
const MILLIONTHS_PER_UNIT = 1_000_000

/** Before the drop and after the station has parked. */
type Change = { now: number; then: number }

export type CoursePreview = {
  /** Where the station would park: the place under the pointer, or the last free one before it. */
  to: MapCoordinates
  distanceUnits: number
  durationMs: number
  supplies: { resourceKey: string; neededUnits: number; storedUnits: number }[]
  /** To the hub that is nearest then. `null` until the hubs are loaded. */
  hubFlight: ({ hubName: string } & Change) | null
  /** Other stations in scan range. `null` without a built scanner. */
  neighbours: Change | null
}

type CoursePreviewInput = {
  from: MapCoordinates
  /** Under the pointer. */
  target: MapCoordinates
  drift: StationDrift
  inventory: readonly InventoryRow[]
  map: Pick<MapSnapshot, 'worldBounds' | 'hubs' | 'scanArea'>
  /** At the clock of the page. */
  others: readonly MapStation[]
  /** From the market feed, for the speed of the freighters. */
  marketHubs: readonly MarketHub[]
}

const drifting = ({ x, y, course }: MapStation) => ({ position: { x, y }, course })

/**
 * What a drop would do. The domain function that finds the end is the server's, so both agree unless
 * another player takes the spot first.
 */
export function previewCourse({
  from,
  target,
  drift,
  inventory,
  map,
  others,
  marketHubs,
}: CoursePreviewInput): CoursePreview {
  // The server gets whole numbers too.
  const wanted = { x: Math.round(target.x), y: Math.round(target.y) }
  const to = courseEnd(
    from,
    wanted,
    drift.reachUnits,
    parkingArea(drift.parking, {
      worldBounds: map.worldBounds,
      hubs: map.hubs,
      otherSpots: others.flatMap((station) => stationKeptPlaces(drifting(station))),
    }),
  )
  const distance = distanceUnits(from, to)
  const durationMs = (distance / drift.speedUnitsPerHour) * MS_PER_HOUR
  const { scanArea } = map
  const inRange = (center: MapCoordinates, places: readonly MapCoordinates[]) =>
    scanArea === null
      ? 0
      : places.filter((place) => isInScanArea({ center, rangeUnits: scanArea.rangeUnits }, place))
          .length
  return {
    to,
    distanceUnits: distance,
    durationMs,
    supplies: drift.consumes.map(({ resourceKey, rateMillionthsPerMs }) => ({
      resourceKey,
      neededUnits: Math.ceil((rateMillionthsPerMs * durationMs) / MILLIONTHS_PER_UNIT),
      storedUnits: inventory.find((row) => row.resourceKey === resourceKey)?.amount ?? 0,
    })),
    hubFlight: hubFlight(from, to, marketHubs),
    neighbours:
      scanArea === null
        ? null
        : {
            now: inRange(from, others),
            then: inRange(
              to,
              others.map((station) => stationParkingSpot(drifting(station))),
            ),
          },
  }
}

function hubFlight(
  from: MapCoordinates,
  to: MapCoordinates,
  hubs: readonly MarketHub[],
): CoursePreview['hubFlight'] {
  // Every freighter flies at one speed, so any leg that the API gave tells it.
  const known = hubs.find(({ distanceUnits: way, legDurationMs }) => way && legDurationMs)
  const [nearest] = [...hubs].sort(
    (one, other) => distanceUnits(to, one) - distanceUnits(to, other),
  )
  if (nearest === undefined || !known?.distanceUnits || !known.legDurationMs) {
    return null
  }
  const msPerUnit = known.legDurationMs / known.distanceUnits
  return {
    hubName: nearest.name,
    now: distanceUnits(from, nearest) * msPerUnit,
    then: distanceUnits(to, nearest) * msPerUnit,
  }
}
