import type { DeliveryTripRules, TradeDockRules } from '@beltwork/domain'
import type { ContractWeekRules } from './contract-rules.js'

export interface DeliveryConfig {
  readonly weeks: ContractWeekRules
  readonly tradeDock: TradeDockRules
  readonly minTradeDockLevel: number
}

export function deliveryTripRules(config: DeliveryConfig): DeliveryTripRules {
  return { tradeDock: config.tradeDock, minTradeDockLevel: config.minTradeDockLevel }
}

/** One speed for every Trade Dock level. */
export function deliveryFreighter(config: DeliveryConfig): { readonly speedUnitsPerMin: number } {
  return { speedUnitsPerMin: config.tradeDock.freighter.moveSpeedUnitsPerMin }
}
