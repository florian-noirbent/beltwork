import type { MiningJournalEntry } from '../../mining/journal.js'
import { miningPhaseEndsAt, type MiningOperation } from '../../mining/operation.js'
import { endDueMiningPhases } from '../../mining/phase-ends.js'
import { addQuantities, ZERO_QUANTITY, type Quantity } from '../../quantity.js'
import type { StationRules } from '../rules.js'
import type { StationState } from '../state.js'
import type { StationSimulation, StationTerm } from '../term.js'

function earliestPhaseEnd(state: StationState): number | null {
  let earliest: number | null = null
  for (const operation of state.miningOperations) {
    const end = miningPhaseEndsAt(operation)
    if (end !== null && (earliest === null || end < earliest)) {
      earliest = end
    }
  }
  return earliest
}

/**
 * Ends the due phases of the mining operations (`endDueMiningPhases`). A rig that comes home adds
 * its whole cargo, even above the storage capacity. The term reads no shared row (ADR-0010).
 */
export const miningPhaseEndTerm: StationTerm = {
  name: 'mining_phase_end',
  step: 'arrivals',

  nextChangeAt(state: StationState): number | null {
    return earliestPhaseEnd(state)
  },

  applyAt(state: StationState, at: number, rules: StationRules): StationSimulation {
    const next = earliestPhaseEnd(state)
    if (next === null || next > at) {
      return { state, journal: [] }
    }

    // Every phase end applied here is due at `at`, since the instants are applied in order.
    const journal: MiningJournalEntry[] = []
    let inventory: Map<string, Quantity> | null = null
    const miningOperations = state.miningOperations.map((operation): MiningOperation => {
      const ended = endDueMiningPhases(operation, at, rules.mining)
      journal.push(...ended.journal)
      for (const [resourceKey, units] of ended.cargo) {
        inventory ??= new Map(state.inventory)
        inventory.set(
          resourceKey,
          addQuantities(inventory.get(resourceKey) ?? ZERO_QUANTITY, units),
        )
      }
      return ended.operation
    })
    return {
      state: { ...state, inventory: inventory ?? state.inventory, miningOperations },
      journal,
    }
  },
}
