import { miningDurationMs } from './durations.js'
import type { MiningOperation } from './operation.js'

type MiningHomeAtInput = Pick<
  MiningOperation,
  'phase' | 'phaseFinishAt' | 'quantityTarget' | 'miningRateUnitsPerMin' | 'travelMs'
>

/**
 * The instant the rig is home if nothing recalls it: the end of its current phase plus the phases
 * that follow.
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
