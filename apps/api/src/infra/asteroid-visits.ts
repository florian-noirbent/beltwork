import type { AsteroidVisit, MiningPhase, MiningReturnReason } from '@beltwork/domain'
import type { SQL } from 'drizzle-orm'
import type { Database, Tx } from '../db/client.js'
import { miningOperations } from '../db/schema.js'

/** The visits of the rigs of every station, by asteroid. */
export async function readAsteroidVisits(
  db: Database | Tx,
  where: SQL | undefined,
): Promise<ReadonlyMap<string, readonly AsteroidVisit[]>> {
  const rows = await db
    .select({
      id: miningOperations.id,
      asteroidId: miningOperations.asteroidId,
      status: miningOperations.status,
      startedAt: miningOperations.startedAt,
      phaseStartedAt: miningOperations.phaseStartedAt,
      phaseFinishAt: miningOperations.phaseFinishAt,
      travelMs: miningOperations.travelMs,
      quantityTarget: miningOperations.quantityTarget,
      miningRateUnitsPerMin: miningOperations.miningRateUnitsPerMin,
      returnReason: miningOperations.returnReason,
    })
    .from(miningOperations)
    .where(where)
  const visits = new Map<string, AsteroidVisit[]>()
  for (const { asteroidId, status, ...row } of rows) {
    const visit: AsteroidVisit = {
      ...row,
      phase: status as MiningPhase,
      startedAt: row.startedAt.getTime(),
      phaseStartedAt: row.phaseStartedAt.getTime(),
      phaseFinishAt: row.phaseFinishAt?.getTime() ?? null,
      returnReason: row.returnReason as MiningReturnReason | null,
    }
    const known = visits.get(asteroidId)
    if (known === undefined) {
      visits.set(asteroidId, [visit])
    } else {
      known.push(visit)
    }
  }
  return visits
}
