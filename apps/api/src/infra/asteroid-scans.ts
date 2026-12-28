import type { WorldBounds } from '@beltwork/domain'
import { and, eq } from 'drizzle-orm'
import type {
  AsteroidScans,
  ScannableAsteroid,
  StoredAsteroidScan,
} from '../application/ports/asteroid-scans.js'
import type { Tx } from '../db/client.js'
import { asteroid, scannedAsteroids } from '../db/schema.js'
import { asteroidCourseColumns, asteroidPositionAt } from './asteroid-position.js'
import { isOnMap } from './map-asteroids.js'

export class DrizzleAsteroidScans implements AsteroidScans<Tx> {
  constructor(private readonly worldBounds: WorldBounds) {}

  async findScannable(tx: Tx, asteroidId: string): Promise<ScannableAsteroid | null> {
    const [row] = await tx
      .select({
        id: asteroid.id,
        ...asteroidCourseColumns,
        remainingUnits: asteroid.remainingUnits,
      })
      .from(asteroid)
      .where(and(eq(asteroid.id, asteroidId), isOnMap(tx)))
      .limit(1)
    return row
      ? {
          id: row.id,
          positionAt: (at) => asteroidPositionAt(row, at, this.worldBounds),
          remainingUnits: row.remainingUnits,
        }
      : null
  }

  async save(tx: Tx, scan: StoredAsteroidScan): Promise<StoredAsteroidScan> {
    const scannedAt = new Date(scan.scannedAt)
    const [row] = await tx
      .insert(scannedAsteroids)
      .values({
        playerId: scan.playerId,
        asteroidId: scan.asteroidId,
        remainingUnits: scan.remainingUnits,
        scannedAt,
        updatedAt: scannedAt,
      })
      .onConflictDoUpdate({
        target: [scannedAsteroids.playerId, scannedAsteroids.asteroidId],
        set: { remainingUnits: scan.remainingUnits, scannedAt, updatedAt: scannedAt },
      })
      .returning({
        playerId: scannedAsteroids.playerId,
        asteroidId: scannedAsteroids.asteroidId,
        remainingUnits: scannedAsteroids.remainingUnits,
        scannedAt: scannedAsteroids.scannedAt,
      })
    return { ...row, scannedAt: row.scannedAt.getTime() }
  }
}
