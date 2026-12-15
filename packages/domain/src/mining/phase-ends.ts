import type { Quantity } from '../quantity.js'
import type { MiningJournalEntry } from './journal.js'
import { miningPhaseEndsAt, type MiningOperation, type MiningRig } from './operation.js'
import {
  arriveAtAsteroid,
  completeMining,
  returnHome,
  type MiningTransition,
} from './transitions.js'

/**
 * The game config that the phase ends of a mining operation read. It is part of the station rules
 * (`StationRules.mining`), built once from the catalog.
 */
export interface MiningRules {
  /** The rig of the mining docks, for its mining speed at the arrival. */
  readonly rig: MiningRig
  /**
   * The composition of every asteroid template of `asteroids.json`, by template id: the ratio of
   * each resource in a rig's cargo. A template that the config no longer has is absent, and the
   * cargo of a rig that mined such an asteroid is lost at its return.
   */
  readonly compositions: ReadonlyMap<string, Readonly<Record<string, number>>>
}

/** What `endDueMiningPhases` did to one operation. */
export interface MiningPhaseEnds {
  /** The operation after every phase end that was due. The same object when none was. */
  readonly operation: MiningOperation
  /** The journal entries of those phase ends, in the order they were applied. */
  readonly journal: readonly MiningJournalEntry[]
  /** The cargo to credit to the station: empty unless the rig came home with some. */
  readonly cargo: ReadonlyMap<string, Quantity>
}

/**
 * Applies the transition that ends the operation's current phase: the arrival, the end of mining or
 * the return, each at its own instant.
 */
function endPhase(operation: MiningOperation, at: number, rules: MiningRules): MiningTransition {
  switch (operation.phase) {
    case 'flying_to_destination':
      return arriveAtAsteroid(operation, at, rules.rig)
    case 'mining':
      return completeMining(operation, at)
    case 'returning':
      return returnHome(operation, at, rules.compositions.get(operation.asteroidTemplateId) ?? null)
  }
}

/**
 * Ends every phase of an operation that finishes at or before `at`, in order, each at its own
 * `phaseFinishAt` (`miningPhaseEndsAt`): the arrival (`arriveAtAsteroid`), the end of mining
 * (`completeMining`) and the return (`returnHome`). It is what the mining term of the station
 * simulation applies at an instant, so the outcome of a trip is the same however late, and in
 * however many settles, the station is brought up to date.
 *
 * None of these transitions reads a shared row (ADR-0010), so the result depends only on the
 * operation, the instant and the rules.
 *
 * @example
 * // A rig that arrived at 50 000, mines 100 units at 60 per minute and flies 50 s home.
 * endDueMiningPhases(flyingOut, 300_000, rules)
 * // operation: completed at 250 000; cargo: the 100 units split by composition;
 * // journal: mining_rig_arrived at 50 000, mining_rig_returned at 250 000
 *
 * @param operation A mining operation, active or not.
 * @param at The instant up to which phase ends apply, included.
 * @param rules The rig and the asteroid compositions.
 * @returns The operation after its due phase ends, their journal entries and the cargo of a
 *   return. A completed operation, or one whose phase ends after `at`, is returned as it is.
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
