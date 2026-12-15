import type { StationTerm } from './term.js'
import { factoryCycleEndTerm } from './terms/factory-cycle-end.js'
import { factoryStartPassTerm } from './terms/factory-start-pass.js'
import { miningPhaseEndTerm } from './terms/mining-phase-end.js'
import { upgradeCompletionTerm } from './terms/upgrade-completion.js'

/**
 * Every term of the station simulation, the list that `simulateStation` and `nextChangeAt` run.
 * Terms of one step of an instant run in the order of this list. A new rule by which a station
 * changes without a command is a module in `terms/` and one entry here, such as the constraints
 * of ADR-0007 in Phase 4. Mining joined in roadmap item `P5-09`: its returns add to the inventory
 * after the factory outputs of the same instant and before the start pass.
 */
export const STATION_TERMS: readonly StationTerm[] = [
  upgradeCompletionTerm,
  factoryCycleEndTerm,
  miningPhaseEndTerm,
  factoryStartPassTerm,
]
