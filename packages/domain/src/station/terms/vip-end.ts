import type { StationState } from '../state.js'
import type { StationTerm } from '../term.js'

/** Dates the end of the paid VIP time in the journal. It changes nothing in the state. */
export const vipEndTerm: StationTerm = {
  name: 'vip_end',
  step: 'level_changes',

  nextChangeAt(state: StationState): number | null {
    return state.vipUntil !== null && state.vipUntil > state.lastSimulatedAt ? state.vipUntil : null
  },

  applyAt(state: StationState, at: number) {
    return {
      state,
      journal: state.vipUntil === at ? [{ kind: 'vip_ended' as const, occurredAt: at }] : [],
    }
  },
}
