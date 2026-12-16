import type { StationRules } from '../rules.js'
import type { StationState } from '../state.js'
import type { StationSimulation, StationTerm } from '../term.js'
import { burnFor, nextConsumptionChangeAt } from '../water.js'

/**
 * Continuous consumption (ADR-0007, sections 6, 8 and 9): every built building with
 * `operational_rules.consumes_per_sec` burns those resources at a constant rate. Today that is
 * water, in the reactor and in life support, so this is the water term, but it burns whatever the
 * config names.
 *
 * Its continuous part, `advance`, burns between two instants with `burnFor`, exactly and the same
 * however the interval is split. The simulation runs it up to an instant before the steps of that
 * instant, so a level change, an arrival or a start at the instant changes the burn only after it.
 *
 * It reports two instants (`nextConsumptionChangeAt`): the dry instant, at which a burned resource
 * runs out and the buildings that consume it are no longer supplied (the reactor falls to its
 * baseline), and, while the station is over capacity, the fits instant, at which burning brings it
 * to capacity. The burn up to the instant already did everything there is to do, so `applyAt`
 * changes nothing: the other steps of the instant run, and the start pass starts a job that
 * `storage_full` blocked. A dry resource is not burned, and the instant is reported again only
 * once the resource arrives again. The term is quiet (`StationTerm.quiet`): it writes no journal
 * entry itself and neither instant is seen outside the station through it, and factory inputs and
 * outputs move both, which a term that is not quiet must not allow. The fits instant is thus no
 * wake instant. The dry instant is one when the station conditions term, at the end of the same
 * instant, writes the `resource_dry` warning there (roadmap item `P4-07`): always, unless the
 * resource came back less than `STATION_CONDITION_HOLD_MS` before, which continues its record.
 *
 * The fast path of the factory cycle end term replays this term itself between cycle ends, since
 * factory inputs and outputs move both instants (`FactoryFloor`).
 */
export const waterConsumptionTerm: StationTerm = {
  name: 'water_consumption',
  step: 'level_changes',
  quiet: true,

  nextChangeAt(state: StationState, rules: StationRules): number | null {
    return nextConsumptionChangeAt(state, rules)
  },

  applyAt(state: StationState): StationSimulation {
    return { state, journal: [] }
  },

  advance(state: StationState, from: number, to: number, rules: StationRules): StationState {
    return burnFor(state, to - from, rules)
  },
}
