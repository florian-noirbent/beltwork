import type { StationProfileResponse } from '@beltwork/contracts'
import { and, eq } from 'drizzle-orm'
import { players, stationNetWorth, stations } from '../db/schema.js'
import { ApiError } from '../errors/api-error.js'
import { netWorthRank } from '../infra/net-worth-board.js'
import { isActiveStation } from '../infra/station-activity.js'
import { mapRules } from '../map/config.js'
import { commanderPortrait } from '../profile/portrait.js'
import type { AppServices } from '../types/api.js'

/**
 * How many throttles of `last_seen_at` a player stays online after it. A player who keeps playing
 * is recorded again within one throttle and the time to their next request.
 */
const ONLINE_THROTTLES = 2

/**
 * A station that the map hides is not found. Whether the player is online comes from their requests
 * alone: an open live stream is no sign of presence (ADR-0014), since a forgotten tab keeps one.
 */
export async function getStationProfile(
  services: Pick<AppServices, 'db' | 'clock' | 'catalog' | 'env'>,
  stationId: string,
): Promise<StationProfileResponse> {
  const now = services.clock.now()
  const [row] = await services.db
    .select({
      playerId: players.id,
      displayName: players.displayName,
      portrait: players.portrait,
      lastSeenAt: players.lastSeenAt,
      netWorth: stationNetWorth.netWorth,
      rank: netWorthRank,
    })
    .from(stations)
    .innerJoin(players, eq(players.id, stations.playerId))
    .leftJoin(stationNetWorth, eq(stationNetWorth.stationId, stations.id))
    .where(and(eq(stations.id, stationId), isActiveStation(now, mapRules(services.catalog))))
  if (!row) {
    throw new ApiError('station_not_found')
  }

  const onlineSince =
    now.getTime() - ONLINE_THROTTLES * services.env.LAST_SEEN_THROTTLE_SECONDS * 1000
  return {
    station_id: stationId,
    display_name: row.displayName,
    portrait: commanderPortrait(row.playerId, row.portrait),
    standing: row.netWorth === null ? null : { rank: row.rank, net_worth_credits: row.netWorth },
    is_online: row.lastSeenAt !== null && row.lastSeenAt.getTime() > onlineSince,
    last_seen_at: row.lastSeenAt?.toISOString() ?? null,
  }
}
