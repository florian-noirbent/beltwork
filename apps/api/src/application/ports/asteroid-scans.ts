import type { Point } from '@beltwork/domain'

/** The asteroid scans. Every method runs in the caller's transaction, under the station lock. */

export interface ScannableAsteroid {
  readonly id: string
  /** The asteroid drifts. `at` is in epoch milliseconds. */
  readonly positionAt: (at: number) => Point
  /** Units that no operation holds. */
  readonly remainingUnits: number
}

export interface StoredAsteroidScan {
  readonly playerId: string
  readonly asteroidId: string
  /** The units the scan saw. */
  readonly remainingUnits: number
  /** In epoch milliseconds. */
  readonly scannedAt: number
}

export interface AsteroidScans<TTx> {
  findScannable(tx: TTx, asteroidId: string): Promise<ScannableAsteroid | null>

  /** At most one scan per player and asteroid. */
  save(tx: TTx, scan: StoredAsteroidScan): Promise<StoredAsteroidScan>
}
