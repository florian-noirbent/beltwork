import type { AsteroidScanResponse } from '@beltwork/contracts'
import { scanRefusal, stationScanArea, type ScannerRules } from '@beltwork/domain'
import { ApiError } from '../errors/api-error.js'
import type { AsteroidScans, ScannableAsteroid } from './ports/asteroid-scans.js'
import { settleStationOfPlayer, type SettleStationDeps } from './settle-station.js'

/** Failure of a scan, answered by the error handler with its code. */
export class AsteroidScanError extends ApiError<
  'station_not_found' | 'asteroid_not_found' | 'scanner_required' | 'out_of_range'
> {}

/** What `scanAsteroid` needs: the settle sequence, the scan store and the scanner rules. */
export type ScanAsteroidDeps<TTx> = SettleStationDeps<TTx> & {
  readonly asteroidScans: AsteroidScans<TTx>
  /** The scanner rules, built once at boot (`scannerRulesFromCatalog`). */
  readonly scannerRules: ScannerRules
}

/** One scan request. */
export type ScanAsteroidRequest = {
  readonly playerId: string
  readonly asteroidId: string
  /** The clock time of the request, in whole milliseconds since the Unix epoch. */
  readonly at: number
}

/**
 * Scans an asteroid from the player's station (`POST /v1/asteroids/:id/scan`, decision D18). It is
 * a station command in the settle sequence (`settleStationOfPlayer`, trigger `command`), so a
 * scanner whose construction or upgrade finished by `at` scans at its new level:
 *
 * 1. the command's preparation finds the asteroid among those the map shows
 *    (`AsteroidScans.findScannable`), in the settle's transaction and under the station lock;
 * 2. the command decides on the settled station and changes nothing in it: it refuses with
 *    `asteroid_not_found` when the map shows no such asteroid, then with `scanner_required`
 *    without a built scanner and `out_of_range` when the asteroid lies beyond the scanner's range
 *    (`stationScanArea`, `scanRefusal`);
 * 3. after the settle, in the same transaction, the player's scan is stored, or replaces the one
 *    stored, with the units that no operation holds and the settle instant.
 *
 * A refusal rolls the settle back with it, and the settle is recorded as `rejected`. A scan never
 * locks the asteroid: it records what it read, and a launch reads the asteroid again under its
 * lock (ADR-0010).
 *
 * @param deps Settle ports, scan store and scanner rules.
 * @param request Player, asteroid and time.
 * @returns The stored scan.
 * @throws AsteroidScanError when the player has no station or the scan is refused.
 */
export async function scanAsteroid<TTx>(
  deps: ScanAsteroidDeps<TTx>,
  request: ScanAsteroidRequest,
): Promise<AsteroidScanResponse> {
  // The asteroid the command allowed, which the write after the settle stores the scan of.
  let allowed: ScannableAsteroid | null = null
  const scan = await settleStationOfPlayer(
    deps,
    {
      playerId: request.playerId,
      effectiveAt: request.at,
      trigger: 'command',
      prepareCommand: async (tx) => {
        const target = await deps.asteroidScans.findScannable(tx, request.asteroidId)
        return (settled) => {
          if (target === null) {
            throw new AsteroidScanError('asteroid_not_found')
          }
          const refusal = scanRefusal(stationScanArea(settled, deps.scannerRules), target.position)
          if (refusal !== null) {
            throw new AsteroidScanError(refusal.code)
          }
          allowed = target
          return settled
        }
      },
    },
    (tx, { state }) => {
      if (allowed === null) {
        throw new Error('the scan command has not run')
      }
      return deps.asteroidScans.save(tx, {
        playerId: state.playerId,
        asteroidId: allowed.id,
        remainingUnits: allowed.remainingUnits,
        scannedAt: state.lastSimulatedAt,
      })
    },
  )
  if (scan === null) {
    throw new AsteroidScanError('station_not_found')
  }
  return {
    scanned: true,
    asteroid_id: scan.asteroidId,
    remaining_units: scan.remainingUnits,
    scanned_at: new Date(scan.scannedAt).toISOString(),
  }
}
