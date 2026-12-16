import { and, eq } from 'drizzle-orm'
import type {
  AsteroidScans,
  ScannableAsteroid,
  StoredAsteroidScan,
} from '../application/ports/asteroid-scans.js'
import type { Tx } from '../db/client.js'
import { asteroid, scannedAsteroids } from '../db/schema.js'
import { isOnMap } from './map-asteroids.js'

/** `AsteroidScans` over the `asteroid` and `scanned_asteroids` tables. */
export class DrizzleAsteroidScans implements AsteroidScans<Tx> {
  async findScannable(tx: Tx, asteroidId: string): Promise<ScannableAsteroid | null> {
    const [row] = await tx
      .select({
        id: asteroid.id,
        x: asteroid.x,
        y: asteroid.y,
        remainingUnits: asteroid.remainingUnits,
      })
      .from(asteroid)
      .where(and(eq(asteroid.id, asteroidId), isOnMap(tx)))
      .limit(1)
    return row
      ? { id: row.id, position: { x: row.x, y: row.y }, remainingUnits: row.remainingUnits }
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
