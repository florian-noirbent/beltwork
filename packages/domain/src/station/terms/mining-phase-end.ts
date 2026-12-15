import type { MiningJournalEntry } from '../../mining/journal.js'
import { miningPhaseEndsAt, type MiningOperation } from '../../mining/operation.js'
import { endDueMiningPhases } from '../../mining/phase-ends.js'
import { addQuantities, ZERO_QUANTITY, type Quantity } from '../../quantity.js'
import type { StationRules } from '../rules.js'
import type { StationState } from '../state.js'
import type { StationSimulation, StationTerm } from '../term.js'

/** The earliest phase end of the station's active mining operations, or `null` when none has one. */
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
 * Mining phase end, step `arrivals` (roadmap item `P5-09`): an operation whose phase finishes
 * reaches its asteroid and starts mining its reserved haul, ends mining and flies home, or comes
 * home, at the phase's `phaseFinishAt` (`endDueMiningPhases`). A rig that comes home adds its whole
 * cargo to the inventory, even above the storage capacity (ADR-0007, section 8), in the same step
 * as the factory outputs, so the start pass of the instant may start a cycle with it. The arrival
 * and the return write their journal entries, dated at their own instant.
 *
 * Every phase time and the cargo are functions of the operation, the rig and the composition of
 * the asteroid's template, because the launch fixed the haul (ADR-0010). The term reads no shared
 * row, so a station's mining is settled on request like its other timers.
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

    // Every phase end applied here is due at `at`: the simulation applies the instants in order.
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
