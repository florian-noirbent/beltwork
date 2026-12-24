import { and, eq, not, sql, type SQL } from 'drizzle-orm'
import type { Tx } from '../db/client.js'
import { players, stations } from '../db/schema.js'
import type { MapRules } from '../map/config.js'

/**
 * A station is active while its player connected less than `inactive_stations.hide_after_days` ago.
 * An inactive one is hidden: it leaves the map, its place may be taken and its wake event stops, so
 * the worker spends nothing on it. Nothing is stored for it.
 */
export function isActiveStation(at: Date, rules: Pick<MapRules, 'hideStationAfterMs'>): SQL {
  const hiddenUpTo = new Date(at.getTime() - rules.hideStationAfterMs)
  return sql`coalesce(${players.lastSeenAt}, ${stations.spawnedAt}) > ${hiddenUpTo}`
}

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
