import { eq, sql } from 'drizzle-orm'
import type {
  PlayerReputation,
  PlayerReputations,
  ReputationGain,
  ReputationOperator,
} from '../application/ports/player-reputations.js'
import type { Tx } from '../db/client.js'
import { lockStationNetWorthRowsOfPlayers } from '../db/row-locks.js'
import { stationNetWorth } from '../db/schema.js'

const reputationColumns = {
  mars: stationNetWorth.marsReputation,
  moon: stationNetWorth.moonReputation,
}

export class DrizzlePlayerReputations implements PlayerReputations<Tx> {
  /** @param scorePerPoint What a point adds to the score (`reputation.score_per_point`). */
  constructor(private readonly scorePerPoint: number) {}

  async find(tx: Tx, playerId: string): Promise<PlayerReputation> {
    const [row] = await tx
      .select(reputationColumns)
      .from(stationNetWorth)
      .where(eq(stationNetWorth.playerId, playerId))
    return row ?? { mars: 0, moon: 0 }
  }

  async add(tx: Tx, operator: ReputationOperator, gains: readonly ReputationGain[]): Promise<void> {
    const pointsByPlayer = new Map(gains.map(({ playerId, points }) => [playerId, points]))
    const rows = await lockStationNetWorthRowsOfPlayers(tx, [...pointsByPlayer.keys()])
    for (const { stationId, playerId } of rows) {
      const points = pointsByPlayer.get(playerId) ?? 0
      await tx
        .update(stationNetWorth)
        .set({
          ...(operator === 'mars'
            ? { marsReputation: sql`${stationNetWorth.marsReputation} + ${points}` }
            : { moonReputation: sql`${stationNetWorth.moonReputation} + ${points}` }),
          reputationScore: sql`${stationNetWorth.reputationScore} + ${points * this.scorePerPoint}`,
        })
        .where(eq(stationNetWorth.stationId, stationId))
    }
  }
}
