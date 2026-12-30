import type { MapAsteroid } from '../../types/app'

/** The nearest asteroid that the station can scan and where no rig mines. */
export function nearestFreeAsteroid(
  asteroids: readonly MapAsteroid[],
  station: { x: number; y: number } | null,
): MapAsteroid | null {
  if (station === null) {
    return null
  }
  const distance = ({ x, y }: MapAsteroid) => Math.hypot(x - station.x, y - station.y)
  return asteroids
    .filter(({ inScanRange, occupiedUntilMs }) => inScanRange && occupiedUntilMs === undefined)
    .reduce<MapAsteroid | null>(
      (nearest, asteroid) =>
        nearest === null || distance(asteroid) < distance(nearest) ? asteroid : nearest,
      null,
    )
}
