import type { AsteroidScanResponse } from '@beltwork/contracts'
import {
  scanRefusal,
  stationPositionAt,
  stationScanArea,
  type ScannerRules,
} from '@beltwork/domain'
import { ApiError } from '../errors/api-error.js'
import type { AsteroidScans, ScannableAsteroid } from './ports/asteroid-scans.js'
import { settleStationOfPlayer, type SettleStationDeps } from './settle-station.js'

class AsteroidScanError extends ApiError<
  'station_not_found' | 'asteroid_not_found' | 'scanner_required' | 'out_of_range'
> {}

type ScanAsteroidDeps<TTx> = SettleStationDeps<TTx> & {
  readonly asteroidScans: AsteroidScans<TTx>
  readonly scannerRules: ScannerRules
}

type ScanAsteroidRequest = {
  readonly playerId: string
  readonly asteroidId: string
  readonly at: number
}

/**
 * Scans an asteroid as a command in the settle sequence, so a scanner that finished by `at` scans
 * at its new level. The scan does not lock the asteroid: a launch reads it again under its lock
 * (ADR-0010).
 */
export async function scanAsteroid<TTx>(
  deps: ScanAsteroidDeps<TTx>,
  request: ScanAsteroidRequest,
): Promise<AsteroidScanResponse> {
  // The asteroid that the write after the settle stores the scan of.
  let allowed: ScannableAsteroid | null = null
  const scan = await settleStationOfPlayer(
    deps,
    {
      playerId: request.playerId,
      effectiveAt: request.at,
      trigger: 'command',
      prepareCommand: async (tx) => {
        const target = await deps.asteroidScans.findScannable(tx, request.asteroidId)
        return (settled, at) => {
          if (target === null) {
            throw new AsteroidScanError('asteroid_not_found')
          }
          const refusal = scanRefusal(
            stationScanArea(
              { position: stationPositionAt(settled, at), buildings: settled.buildings },
              deps.scannerRules,
            ),
            target.positionAt(at),
          )
          if (refusal !== null) {
            throw new AsteroidScanError(refusal.code)
          }
          // A waiting trip that this settle launched has taken units there.
          const { remainingUnits } = settled.asteroids.get(target.id) ?? target
          allowed = { ...target, remainingUnits }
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
