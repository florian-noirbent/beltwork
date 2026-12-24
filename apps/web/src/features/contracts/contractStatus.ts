import { deliveryAllowed } from '@beltwork/domain'
import type { BuildingRow } from '../../types/app'
import { tradeDockLevelOf } from '../station/tradeDock'
import type { ContractView, ContractWeekView, DeliveryGateView } from './contractModels'

export type ContractState = 'open' | 'filled' | 'closed'

/** A filled contract takes no more units even before its week ends. */
export function contractState(
  contract: Pick<ContractView, 'committedUnits' | 'demandUnits'>,
  week: Pick<ContractWeekView, 'current' | 'closesAtMs'>,
  nowMs: number,
): ContractState {
  if (contract.committedUnits >= contract.demandUnits) {
    return 'filled'
  }
  return week.current && nowMs < week.closesAtMs ? 'open' : 'closed'
}

/** Zero once the week is over. */
export function weekTimeLeftMs(week: Pick<ContractWeekView, 'closesAtMs'>, nowMs: number): number {
  return Math.max(0, week.closesAtMs - nowMs)
}

export type ChangeDirection = 'up' | 'down' | 'same'

type ContractChange = {
  reward: { previous: number; direction: ChangeDirection }
  demand: { previous: number; direction: ChangeDirection }
} | null

function directionOf(previous: number, current: number): ChangeDirection {
  if (current > previous) {
    return 'up'
  }
  return current < previous ? 'down' : 'same'
}

/** Against the contract of the same template the week before (ADR-0011, section 4). */
export function contractChange(
  contract: Pick<ContractView, 'previous' | 'rewardPerUnitCredits' | 'demandUnits'>,
): ContractChange {
  if (contract.previous === null) {
    return null
  }
  return {
    reward: {
      previous: contract.previous.rewardPerUnitCredits,
      direction: directionOf(contract.previous.rewardPerUnitCredits, contract.rewardPerUnitCredits),
    },
    demand: {
      previous: contract.previous.demandUnits,
      direction: directionOf(contract.previous.demandUnits, contract.demandUnits),
    },
  }
}

/** The gate that the commit checks too. */
export function contractsUnlocked(tradeDockLevel: number, minTradeDockLevel: number): boolean {
  return deliveryAllowed(tradeDockLevel, minTradeDockLevel)
}

type StationGate = {
  tradeDockLevel: number
  minTradeDockLevel: number
  unlocked: boolean
}

export function stationGate(
  gate: DeliveryGateView,
  buildings: readonly Pick<BuildingRow, 'type' | 'level'>[],
): StationGate {
  const tradeDockLevel = Math.max(gate.tradeDockLevel, tradeDockLevelOf(buildings))
  return {
    tradeDockLevel,
    minTradeDockLevel: gate.minTradeDockLevel,
    unlocked: contractsUnlocked(tradeDockLevel, gate.minTradeDockLevel),
  }
}

/**
 * The contract is open, the station is at the gate, and a freighter that leaves now still meets the
 * cycler.
 */
export function canDeliver(
  state: ContractState,
  unlocked: boolean,
  lastDeliveryAtMs: number | null,
  nowMs: number,
): boolean {
  return state === 'open' && unlocked && lastDeliveryAtMs !== null && nowMs <= lastDeliveryAtMs
}
