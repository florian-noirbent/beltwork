import type { LockedAsteroid, StationState, WorldBounds } from '@beltwork/domain'
import { and, eq, inArray, sql } from 'drizzle-orm'
import type { AsteroidLocks } from '../application/ports/asteroid-locks.js'
import type { Tx } from '../db/client.js'
import { lockAsteroidRow } from '../db/row-locks.js'
import { readAsteroidVisits } from './asteroid-visits.js'
import { asteroid, miningOperations, scannedAsteroids } from '../db/schema.js'
import { asteroidCourseColumns, asteroidPositionAt } from './asteroid-position.js'
import { requestAsteroidBeltTopUp } from '../services/asteroid-belt.service.js'

export class DrizzleAsteroidLocks implements AsteroidLocks<Tx> {
  constructor(private readonly worldBounds: WorldBounds) {}

  async lock(
    tx: Tx,
    playerId: string,
    asteroidIds: readonly string[],
  ): Promise<StationState['asteroids']> {
    const ids = [...new Set(asteroidIds)].sort()
    for (const id of ids) {
      await lockAsteroidRow(tx, id)
    }
    const rows = await tx
      .select({
        id: asteroid.id,
        templateId: asteroid.templateId,
        ...asteroidCourseColumns,
        remainingUnits: asteroid.remainingUnits,
        isDepleted: asteroid.isDepleted,
        scannedUnits: scannedAsteroids.remainingUnits,
      })
      .from(asteroid)
      .leftJoin(
        scannedAsteroids,
        and(eq(scannedAsteroids.asteroidId, asteroid.id), eq(scannedAsteroids.playerId, playerId)),
      )
      .where(inArray(asteroid.id, ids))
    // Read after the locks: a launch, an arrival or a recall at the asteroid holds its lock.
    const visits = await readAsteroidVisits(tx, inArray(miningOperations.asteroidId, ids))
    const locked = new Map<string, LockedAsteroid | null>(ids.map((id) => [id, null]))
    for (const row of rows) {
      const { id, templateId, remainingUnits, isDepleted, scannedUnits } = row
      locked.set(id, {
        id,
        templateId,
        positionAt: (at) => asteroidPositionAt(row, at, this.worldBounds),
        remainingUnits,
        isDepleted,
        scannedUnits,
        visits: visits.get(id) ?? [],
        changedAt: null,
      })
    }
    return locked
  }

  async save(
    tx: Tx,
    playerId: string,
    locked: StationState['asteroids'],
    next: StationState['asteroids'],
  ): Promise<void> {
    for (const row of next.values()) {
      if (row === null || row.changedAt === null) {
        continue
      }
      const at = new Date(row.changedAt)
      await saveUnits(tx, playerId, row, at)
      if (row.isDepleted && locked.get(row.id)?.isDepleted === false) {
        await requestAsteroidBeltTopUp(tx, { trigger: 'depletion', asteroidId: row.id, at })
      }
    }
  }
}

/** Other transactions write both rows, so their times never move back. */
async function saveUnits(tx: Tx, playerId: string, row: LockedAsteroid, at: Date): Promise<void> {
  const { id: asteroidId, remainingUnits, isDepleted } = row
  await tx
    .update(asteroid)
    .set({
      remainingUnits,
      isDepleted,
      updatedAt: sql`greatest(${asteroid.updatedAt}, ${at}::timestamptz)`,
    })
    .where(eq(asteroid.id, asteroidId))

  await tx
    .insert(scannedAsteroids)
    .values({ playerId, asteroidId, remainingUnits, scannedAt: at, updatedAt: at })
    .onConflictDoUpdate({
      target: [scannedAsteroids.playerId, scannedAsteroids.asteroidId],
      set: {
        remainingUnits,
        scannedAt: sql`greatest(${scannedAsteroids.scannedAt}, ${at}::timestamptz)`,
        updatedAt: sql`greatest(${scannedAsteroids.updatedAt}, ${at}::timestamptz)`,
      },
    })
}
