import { sql, type SQL } from 'drizzle-orm'
import { players, stations } from '../db/schema.js'
import type { MapRules } from '../map/config.js'

/**
 * The condition that makes a station active at an instant: its player connected less than
 * `inactive_stations.hide_after_days` of `gameconfig/map.json` before it. A player who has never
 * connected counts from the creation of the station. An inactive station is hidden: the map does
 * not show it, and new stations and asteroids may take its place. Nothing is stored for it, so a
 * station is hidden the moment the time is up, and everything else of it, such as its production,
 * goes on.
 *
 * @param at The instant the condition is judged at.
 * @param rules Map settings from `mapRules`.
 * @returns A condition on `stations` joined to its row of `players`.
 */
export function isActiveStation(at: Date, rules: Pick<MapRules, 'hideStationAfterMs'>): SQL {
  const hiddenUpTo = new Date(at.getTime() - rules.hideStationAfterMs)
  return sql`coalesce(${players.lastSeenAt}, ${stations.spawnedAt}) > ${hiddenUpTo}`
}
