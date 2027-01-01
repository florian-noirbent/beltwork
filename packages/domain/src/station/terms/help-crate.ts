import { receiveGoods } from '../commands/receive.js'
import type { StationJournalEntry } from '../journal.js'
import type { IncomingCrate, StationState } from '../state.js'
import type { StationSimulation, StationTerm } from '../term.js'

function earliestArrival(state: StationState): number | null {
  return state.incomingCrates.reduce<number | null>(
    (earliest, { arriveAt }) => (earliest === null || arriveAt < earliest ? arriveAt : earliest),
    null,
  )
}

function byInstantThenId(left: IncomingCrate, right: IncomingCrate): number {
  return left.arriveAt - right.arriveAt || (left.id < right.id ? -1 : 1)
}

/**
 * The help crates that other players sent (ADR-0023). At `arriveAt` the goods enter the inventory
 * whatever the storage capacity, and the crate leaves the state.
 */
export const helpCrateTerm: StationTerm = {
  name: 'help_crate',
  step: 'arrivals',

  nextChangeAt: earliestArrival,

  applyAt(state: StationState, at: number): StationSimulation {
    const next = earliestArrival(state)
    if (next === null || next > at) {
      return { state, journal: [] }
    }
    const due = state.incomingCrates.filter((crate) => crate.arriveAt <= at).sort(byInstantThenId)
    let received = state
    const journal: StationJournalEntry[] = []
    for (const crate of due) {
      received = receiveGoods(received, crate.cargo)
      journal.push({
        kind: 'help_crate_received',
        occurredAt: crate.arriveAt,
        helpRequestId: crate.id,
        senderName: crate.senderName,
        cargo: crate.cargo,
      })
    }
    return {
      state: {
        ...received,
        incomingCrates: state.incomingCrates.filter((crate) => crate.arriveAt > at),
      },
      journal,
    }
  },
}
