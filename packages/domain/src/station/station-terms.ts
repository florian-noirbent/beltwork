import type { StationTerm } from './term.js'
import { upgradeCompletionTerm } from './terms/upgrade-completion.js'

/**
 * Every term of the station simulation, the list that `simulateStation` and `nextChangeAt` run.
 * Terms of one step of an instant run in the order of this list. A new rule by which a station
 * changes without a command is a module in `terms/` and one entry here: factories in `P3-08`, the
 * constraints of ADR-0007 in Phase 4, mining in `P5-09`.
 */
export const STATION_TERMS: readonly StationTerm[] = [upgradeCompletionTerm]
