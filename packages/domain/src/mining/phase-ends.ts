import type { Quantity } from '../quantity.js'
import type { MiningJournalEntry } from './journal.js'
import { miningPhaseEndsAt, type MiningOperation } from './operation.js'
import {
  arriveAtAsteroid,
  completeMining,
  returnHome,
  type MiningTransition,
} from './transitions.js'

export interface MiningRules {
  /**
   * The composition by asteroid template. The cargo of a template that the config no longer has is
   * lost at the return.
   */
  readonly compositions: ReadonlyMap<string, Readonly<Record<string, number>>>
}

interface MiningPhaseEnds {
  readonly operation: MiningOperation
  /** In the order in which they were applied. */
  readonly journal: readonly MiningJournalEntry[]
  /** Empty unless the rig came home with some. */
  readonly cargo: ReadonlyMap<string, Quantity>
}

function endPhase(operation: MiningOperation, at: number, rules: MiningRules): MiningTransition {
  switch (operation.phase) {
    case 'flying_to_destination':
      return arriveAtAsteroid(operation, at)
    case 'mining':
      return completeMining(operation, at)
    case 'returning':
      return returnHome(operation, at, rules.compositions.get(operation.asteroidTemplateId) ?? null)
  }
}

/**
 * Ends every phase that is due at `at`, each at its own `phaseFinishAt`, so the outcome does not
 * depend on when the station is settled.
 */
export function endDueMiningPhases(
  operation: MiningOperation,
  at: number,
  rules: MiningRules,
): MiningPhaseEnds {
  let current = operation
  const journal: MiningJournalEntry[] = []
  let cargo: ReadonlyMap<string, Quantity> = new Map()
  for (
    let endsAt = miningPhaseEndsAt(current);
    endsAt !== null && endsAt <= at;
    endsAt = miningPhaseEndsAt(current)
  ) {
    const ended = endPhase(current, endsAt, rules)
    current = ended.operation
    journal.push(...ended.journal)
    if (ended.cargo.size > 0) {
      cargo = ended.cargo
    }
  }
  return { operation: current, journal, cargo }
}
