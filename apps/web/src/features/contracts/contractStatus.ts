import { deliveryAllowed } from '@beltwork/domain'
import type { BuildingRow } from '../../types/app'
import { tradeDockLevelOf } from '../station/tradeDock'
import type { ContractView, ContractWeekView, DeliveryGateView } from './contractModels'

/** The rules of a contract that the page states, from its fields and the clock. */

/** Where a contract stands: it takes deliveries, its demand is reached, or its week is over. */
export type ContractState = 'open' | 'filled' | 'closed'

/**
 * Where a contract stands at an instant. A filled contract takes no more units even before its
 * week ends; a contract of a week that is over takes none, filled or not.
 *
 * @param contract The contract.
 * @param week Its week.
 * @param nowMs The instant.
 * @returns The state.
 */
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

/**
 * Milliseconds left in the week at an instant, zero once it is over.
 *
 * @param week The week.
 * @param nowMs The instant.
 * @returns Whole milliseconds, at least zero.
 */
export function weekTimeLeftMs(week: Pick<ContractWeekView, 'closesAtMs'>, nowMs: number): number {
  return Math.max(0, week.closesAtMs - nowMs)
}

/** How a value changed from the contract of the week before. */
export type ChangeDirection = 'up' | 'down' | 'same'

/** How a contract changed from its predecessor, or `null` for one that has none. */
export type ContractChange = {
  reward: { previous: number; direction: ChangeDirection }
  demand: { previous: number; direction: ChangeDirection }
} | null

function directionOf(previous: number, current: number): ChangeDirection {
  if (current > previous) {
    return 'up'
  }
  return current < previous ? 'down' : 'same'
}

/**
 * How a contract's reward per unit and demand changed from the contract of the same template the
 * week before (the controller of ADR-0011, section 4).
 *
 * @param contract The contract.
 * @returns Each value with its direction, or `null` for a first contract or a past week.
 */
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

/**
 * Whether a station with a Trade Dock of a level may see and deliver to contracts: the gate of
 * decision D30, `deliveryAllowed` of `@beltwork/domain`, which the commit checks too.
 *
 * @param tradeDockLevel The station's Trade Dock level, zero without one.
 * @param minTradeDockLevel The level from which contracts open, as the API reports it.
 * @returns `true` at or above the gate.
 */
export function contractsUnlocked(tradeDockLevel: number, minTradeDockLevel: number): boolean {
  return deliveryAllowed(tradeDockLevel, minTradeDockLevel)
}

/** The station's standing at the gate of contracts. */
export type StationGate = {
  /** The Trade Dock level the page counts with. */
  tradeDockLevel: number
  minTradeDockLevel: number
  unlocked: boolean
}

/**
 * The station's standing at the gate, from the gate the API reported and the station's buildings.
 * The level is the higher of the stored level of the API's answer and the level of the station's
 * snapshot: a level only rises, and either may be the newer.
 *
 * @param gate The gate of the last `GET /v1/contracts`.
 * @param buildings The station's buildings, from its snapshot.
 * @returns The level, the gate and whether the station reaches it.
 */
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
 * Whether the player can send a delivery to a contract at an instant: the contract is open, the
 * station is at the gate, and a freighter that leaves now still meets the cycler.
 *
 * @param state The contract's state.
 * @param unlocked Whether the station is at the gate.
 * @param lastDeliveryAtMs The station's last instant for a delivery, `null` when there is none
 *   (no station, or no instant of the week early enough).
 * @param nowMs The instant.
 * @returns `true` when a delivery may be sent.
 */
export function canDeliver(
  state: ContractState,
  unlocked: boolean,
  lastDeliveryAtMs: number | null,
  nowMs: number,
): boolean {
  return state === 'open' && unlocked && lastDeliveryAtMs !== null && nowMs <= lastDeliveryAtMs
}
