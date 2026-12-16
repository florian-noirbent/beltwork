import type { DeliveryTripRules, TradeDockRules } from '@beltwork/domain'
import type { ContractWeekRules } from './contract-rules.js'

/** The game config the delivery use cases read, built once per request from the catalog. */
export interface DeliveryConfig {
  /** The contract rules: the templates, the cycler and the floor of the count. */
  readonly weeks: ContractWeekRules
  /** The Trade Dock: its freighter, whose speed meets the cycler, and its freighter slots. */
  readonly tradeDock: TradeDockRules
  /** `min_trade_dock_level` of `contracts.json`: the gate of contracts (D30). */
  readonly minTradeDockLevel: number
}

/**
 * The rules of the station side of a delivery (`deliveryTripStationRefusal`, `commitDeliveryTrip`).
 *
 * @param config The delivery config.
 * @returns The Trade Dock rules and the gate.
 */
export function deliveryTripRules(config: DeliveryConfig): DeliveryTripRules {
  return { tradeDock: config.tradeDock, minTradeDockLevel: config.minTradeDockLevel }
}

/**
 * The freighter of a delivery trip, as `quoteDeliveryTrip` reads it: one speed for every Trade
 * Dock level (`operational_rules.freighter`).
 *
 * @param config The delivery config.
 * @returns The freighter's speed in map units per minute.
 */
export function deliveryFreighter(config: DeliveryConfig): { readonly speedUnitsPerMin: number } {
  return { speedUnitsPerMin: config.tradeDock.freighter.moveSpeedUnitsPerMin }
}
