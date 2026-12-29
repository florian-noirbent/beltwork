import type { Quantity } from '../quantity.js'
import { findsAsteroidOccupied, type AsteroidVisit } from './occupancy.js'
import type { MiningJournalEntry } from './journal.js'
import { miningPhaseEndsAt, type MiningOperation } from './operation.js'
import {
  arriveAtAsteroid,
  completeMining,
  returnHome,
  type AsteroidUnitsChange,
  type MiningTransition,
} from './transitions.js'

export interface MiningRules {
  /**
   * The composition by asteroid template. The cargo of a template that the config no longer has is
   * lost at the return.
   */
  readonly compositions: ReadonlyMap<string, Readonly<Record<string, number>>>
}

/** What the settle holds locked of an asteroid where a rig arrives. */
export interface ArrivalAsteroid {
  /** Of the rigs of every station. The arriving rig may be among them. */
  readonly visits: readonly AsteroidVisit[]
  readonly remainingUnits: number
}

interface MiningPhaseEnds {
  readonly operation: MiningOperation
  /** In the order in which they were applied. */
  readonly journal: readonly MiningJournalEntry[]
  /** Empty unless the rig came home with some. */
  readonly cargo: ReadonlyMap<string, Quantity>
  /** The reservation that a rig turned back at an occupied asteroid gave back, or `null`. */
  readonly release: (AsteroidUnitsChange & { readonly at: number }) | null
}

function endPhase(
  operation: MiningOperation,
  at: number,
  rules: MiningRules,
  asteroid: ArrivalAsteroid | null,
): MiningTransition {
  switch (operation.phase) {
    case 'flying_to_destination':
      return arriveAtAsteroid(operation, at, {
        occupied: asteroid !== null && findsAsteroidOccupied(operation, asteroid.visits),
        asteroidRemainingUnits: asteroid?.remainingUnits ?? 0,
      })
    case 'mining':
      return completeMining(operation, at)
    case 'returning':
      return returnHome(operation, at, rules.compositions.get(operation.asteroidTemplateId) ?? null)
  }
}

/**
 * Ends every phase that is due at `at`, each at its own `phaseFinishAt`, so the outcome does not
 * depend on when the station is settled. `asteroid` is only read when the rig arrives, and without
 * one the rig has the asteroid to itself.
 */
export function endDueMiningPhases(
  operation: MiningOperation,
  at: number,
  rules: MiningRules,
  asteroid: ArrivalAsteroid | null,
): MiningPhaseEnds {
  let current = operation
  const journal: MiningJournalEntry[] = []
  let cargo: ReadonlyMap<string, Quantity> = new Map()
  let release: MiningPhaseEnds['release'] = null
  for (
    let endsAt = miningPhaseEndsAt(current);
    endsAt !== null && endsAt <= at;
    endsAt = miningPhaseEndsAt(current)
  ) {
    const ended = endPhase(current, endsAt, rules, asteroid)
    current = ended.operation
    journal.push(...ended.journal)
    if (ended.cargo.size > 0) {
      cargo = ended.cargo
    }
    if (ended.asteroidChange !== null) {
      release = { ...ended.asteroidChange, at: endsAt }
    }
  }
  return { operation: current, journal, cargo, release }
}
