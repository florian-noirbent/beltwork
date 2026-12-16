import { miningDurationMs } from './durations.js'
import type { MiningOperation } from './operation.js'

/**
 * What `miningOperationHomeAt` reads of an active operation: the fields a client also has in the
 * station snapshot.
 */
export type MiningHomeAtInput = Pick<
  MiningOperation,
  'phase' | 'phaseFinishAt' | 'quantityTarget' | 'miningRateUnitsPerMin' | 'travelMs'
>

/**
 * The instant an active operation's rig is home, if nothing recalls it: the end of its current
 * phase, then the phases that follow as `arriveAtAsteroid`, `completeMining` and `returnHome`
 * date them (roadmap item `P5-06`).
 *
 * - While flying home, the end of the phase.
 * - While mining, the end of the phase and the one-way flight home (`travelMs`).
 * - While flying out, the end of the phase, the mining of the haul (`miningDurationMs` at the
 *   operation's rate), and the flight home. An operation that holds nothing, which only one
 *   launched before roadmap item `P5-08` can do, turns home on arrival, so it does not mine.
 *
 * @param operation An active operation, or its snapshot.
 * @returns The instant in milliseconds, or `null` for an operation stored without a phase finish.
 */
export function miningOperationHomeAt(operation: MiningHomeAtInput): number | null {
  if (operation.phaseFinishAt === null) {
    return null
  }
  switch (operation.phase) {
    case 'returning':
      return operation.phaseFinishAt
    case 'mining':
      return operation.phaseFinishAt + operation.travelMs
    case 'flying_to_destination': {
      const miningMs =
        operation.quantityTarget > 0
          ? miningDurationMs(operation.quantityTarget, operation.miningRateUnitsPerMin)
          : 0
      return operation.phaseFinishAt + miningMs + operation.travelMs
    }
  }
}
