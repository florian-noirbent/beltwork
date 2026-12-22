import { and, eq, not, sql, type SQL } from 'drizzle-orm'
import type { Tx } from '../db/client.js'
import { players, stations } from '../db/schema.js'
import type { MapRules } from '../map/config.js'

/**
 * The condition that makes a station active at an instant: its player connected less than
 * `inactive_stations.hide_after_days` of `gameconfig/map.json` before it. A player who has never
 * connected counts from the creation of the station. An inactive station is hidden: the map does
 * not show it, new stations and asteroids may take its place, and its wake event stops
 * (`station-wake.handler.ts`), so the worker spends nothing on it. Nothing is stored for it, so a
 * station is hidden the moment the time is up.
 *
 * @param at The instant the condition is judged at.
 * @param rules Map settings from `mapRules`.
 * @returns A condition on `stations` joined to its row of `players`.
 */
export function isActiveStation(at: Date, rules: Pick<MapRules, 'hideStationAfterMs'>): SQL {
  const hiddenUpTo = new Date(at.getTime() - rules.hideStationAfterMs)
  return sql`coalesce(${players.lastSeenAt}, ${stations.spawnedAt}) > ${hiddenUpTo}`
}

/**
 * Whether a station is hidden at an instant, the opposite of `isActiveStation`.
 *
 * @param tx Transaction of the caller.
 * @param stationId Station.
 * @param at The instant the condition is judged at.
 * @param rules Map settings from `mapRules`.
 * @returns `true` when the station exists and is hidden.
 */
export async function isStationHidden(
  tx: Tx,
  stationId: string,
  at: Date,
  rules: Pick<MapRules, 'hideStationAfterMs'>,
): Promise<boolean> {
  const rows = await tx
    .select({ id: stations.id })
    .from(stations)
    .innerJoin(players, eq(players.id, stations.playerId))
    .where(and(eq(stations.id, stationId), not(isActiveStation(at, rules))))
  return rows.length > 0
}
