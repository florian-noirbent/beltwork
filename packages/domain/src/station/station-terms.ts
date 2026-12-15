import type { StationTerm } from './term.js'
import { factoryCycleEndTerm } from './terms/factory-cycle-end.js'
import { factoryStartPassTerm } from './terms/factory-start-pass.js'
import { upgradeCompletionTerm } from './terms/upgrade-completion.js'
import { waterConsumptionTerm } from './terms/water-consumption.js'

/**
 * Every term of the station simulation, the list that `simulateStation` and `nextChangeAt` run.
 * Terms of one step of an instant run in the order of this list. A new rule by which a station
 * changes without a command is a module in `terms/` and one entry here: the constraints of
 * ADR-0007 in Phase 4, mining in `P5-09`.
 *
 * Power has no term: it is a balance computed from the state (`power.ts`), with no instant of its
 * own (ADR-0007, section 9).
 */
export const STATION_TERMS: readonly StationTerm[] = [
  waterConsumptionTerm,
  upgradeCompletionTerm,
  factoryCycleEndTerm,
  factoryStartPassTerm,
]
