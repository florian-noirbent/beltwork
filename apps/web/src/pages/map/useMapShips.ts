import { useCallback, useEffect, useRef } from 'react'
import { fetchMapShips, type MapShipsState } from '../../features/station/api'
import { usePollingFeed } from '../../hooks/usePollingFeed'
import type { MapShip, MapSnapshot } from '../../types/app'

/** How long a ship that leaves while the map is open may take to show. */
export const MAP_SHIPS_POLL_MS = 20_000

/**
 * The map loads again only for a player who used the page this recently. A map load records a
 * connection, which a tab left open must not (ADR-0014, Consequences).
 */
const PLAYER_PRESENT_MS = 60_000
const PLAYER_EVENTS = ['pointermove', 'pointerdown', 'wheel', 'keydown'] as const

const NO_SHIPS: readonly MapShip[] = []

/** The stations and asteroids of the ships that the map snapshot does not hold. */
function idsNotOnMap(
  ships: readonly MapShip[],
  { stations, asteroids }: Pick<MapSnapshot, 'stations' | 'asteroids'>,
): string[] {
  const known = new Set([...stations, ...asteroids].map(({ id }) => id))
  const needed = ships.flatMap(({ stationId, destination }) =>
    destination.kind === 'asteroid' ? [stationId, destination.asteroidId] : [stationId],
  )
  return [...new Set(needed)].filter((id) => !known.has(id))
}

/**
 * The other players' ships while the map is open. A ship may leave from a station or for an asteroid
 * that is newer than the map snapshot. The map then loads again, once for each such id, while the
 * player is there.
 */
export function useMapShips({
  mapSnapshot,
  isMapLoading,
  refreshMapSnapshot,
}: {
  mapSnapshot: MapSnapshot
  isMapLoading: boolean
  refreshMapSnapshot: () => Promise<void>
}): readonly MapShip[] {
  // Each state holds every ship as of its own cursor, so a failed load, a late answer or two at once
  // lose no change: the next load asks for what followed the state it starts from.
  const lastStateRef = useRef<MapShipsState | null>(null)
  const load = useCallback(async () => {
    const state = await fetchMapShips(lastStateRef.current)
    lastStateRef.current = state
    return state.ships
  }, [])
  const ships = usePollingFeed(load, MAP_SHIPS_POLL_MS).snapshot ?? NO_SHIPS
  const lookedForRef = useRef(new Set<string>())

  const lastUsedAtRef = useRef(0)
  useEffect(() => {
    const markUsed = () => {
      lastUsedAtRef.current = Date.now()
    }
    markUsed()
    PLAYER_EVENTS.forEach((type) => window.addEventListener(type, markUsed, { passive: true }))
    return () => {
      PLAYER_EVENTS.forEach((type) => window.removeEventListener(type, markUsed))
    }
  }, [])

  useEffect(() => {
    if (isMapLoading || Date.now() - lastUsedAtRef.current > PLAYER_PRESENT_MS) {
      return
    }
    const lookedFor = lookedForRef.current
    const missing = idsNotOnMap(ships, mapSnapshot).filter((id) => !lookedFor.has(id))
    if (missing.length === 0) {
      return
    }
    missing.forEach((id) => lookedFor.add(id))
    refreshMapSnapshot().catch(() => {
      // The next poll tries again.
      missing.forEach((id) => lookedFor.delete(id))
    })
  }, [isMapLoading, mapSnapshot, refreshMapSnapshot, ships])

  return ships
}
