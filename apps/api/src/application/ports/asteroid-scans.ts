import type { Point } from '@beltwork/domain'

/**
 * Port of the asteroid scans (decision D18, roadmap item `P5-03`): it finds an asteroid that the map
 * shows and stores a player's scan of it. The Drizzle adapter is `infra/asteroid-scans.ts`.
 *
 * Every method runs inside a transaction that the caller opened. `TTx` is the adapter's
 * transaction handle, which application code passes along without looking inside. The scan use
 * case calls it after the settle of the player's station, under the station lock; it takes no lock
 * of its own.
 */

/** An asteroid that the map shows, as a scan reads it. */
export interface ScannableAsteroid {
  readonly id: string
  readonly position: Point
  /** Units on the asteroid that no operation holds, which the scan records. */
  readonly remainingUnits: number
}

/** A player's scan of an asteroid, as stored: at most one per player and asteroid. */
export interface StoredAsteroidScan {
  readonly playerId: string
  readonly asteroidId: string
  /** The units the scan saw. */
  readonly remainingUnits: number
  /** Instant of the scan, in whole milliseconds since the Unix epoch. */
  readonly scannedAt: number
}

export interface AsteroidScans<TTx> {
  /**
   * Reads an asteroid that the map shows: one that is not depleted, or a depleted one that an
   * active mining operation still targets (`isOnMap` of `infra/map-asteroids.ts`), so a player
   * can scan every asteroid the map shows and no other.
   *
   * @param tx Transaction of the caller.
   * @param asteroidId The asteroid.
   * @returns The asteroid, or `null` when the map shows no such asteroid.
   */
  findScannable(tx: TTx, asteroidId: string): Promise<ScannableAsteroid | null>

  /**
   * Stores a player's scan of an asteroid, or replaces the one stored.
   *
   * @param tx Transaction of the caller.
   * @param scan The scan.
   * @returns The scan as stored.
   */
  save(tx: TTx, scan: StoredAsteroidScan): Promise<StoredAsteroidScan>
}
