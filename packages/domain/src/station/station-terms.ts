import type { StationTerm } from './term.js'
import { factoryCycleEndTerm } from './terms/factory-cycle-end.js'
import { factoryStartPassTerm } from './terms/factory-start-pass.js'
import { miningPhaseEndTerm } from './terms/mining-phase-end.js'
import { stationConditionsTerm } from './terms/station-conditions.js'
import { stationFactorTerm } from './terms/station-factor.js'
import { tradeTripTerm } from './terms/trade-trip.js'
import { upgradeCompletionTerm } from './terms/upgrade-completion.js'
import { waterConsumptionTerm } from './terms/water-consumption.js'

/**
 * Every term of the station simulation, the list that `simulateStation` and `nextChangeAt` run.
 * Terms of one step of an instant run in the order of this list. A new rule by which a station
 * changes without a command is a module in `terms/` and one entry here, such as the constraints
 * of ADR-0007 in Phase 4. Mining joined in roadmap item `P5-09`: its returns add to the inventory
 * after the factory outputs of the same instant and before the start pass. Trade trips (roadmap
 * item `P6-13`) come after mining, in the same `arrivals` step: master's order stays as it was, the
 * inventory additions of the two terms commute, so the place only orders the journal entries of
 * one instant (mining before trade), and a trip's goods, water included, are in the inventory
 * before the start pass of that instant, as the mining cargo is. The water term reports its dry
 * and fits instants again from the state after the return, as after a rig's return.
 *
 * Power and heat have no term of their own: they are balances computed from the state
 * (`power.ts`, `heat.ts`), with no instant of their own (ADR-0007, section 9). The rigs away that
 * they read are the active mining operations, which change only at instants the mining term reports
 * or by a command. The station factor term (roadmap item `P4-04`), the one term of step
 * `station_factor`, reads both at an instant and fixes the duration of every cycle that the start
 * pass started then.
 * The station conditions term (roadmap item `P4-07`), the one term of the last step, then reads
 * the conditions that the journal watches from the state the instant leaves.
 */
export const STATION_TERMS: readonly StationTerm[] = [
  waterConsumptionTerm,
  upgradeCompletionTerm,
  factoryCycleEndTerm,
  miningPhaseEndTerm,
  tradeTripTerm,
  factoryStartPassTerm,
  stationFactorTerm,
  stationConditionsTerm,
]
