import {
  launchedCraft,
  type DeliveryTripRules,
  type StationState,
  type TradeDockRules,
  type VipRules,
} from '@beltwork/domain'
import type { ContractWeekRules } from './contract-rules.js'

export interface DeliveryConfig {
  readonly weeks: ContractWeekRules
  readonly tradeDock: TradeDockRules
  readonly minTradeDockLevel: number
  readonly vip: VipRules
}

export function deliveryTripRules(config: DeliveryConfig): DeliveryTripRules {
  return { tradeDock: config.tradeDock, minTradeDockLevel: config.minTradeDockLevel }
}

/** As it flies when it leaves at `at`: at one speed for every Trade Dock level. */
export function deliveryFreighter(
  config: DeliveryConfig,
  station: Pick<StationState, 'vipUntil'>,
  at: number,
): { readonly speedUnitsPerMin: number } {
  const craft = launchedCraft(config.tradeDock.freighter, station, at, config.vip)
  return { speedUnitsPerMin: craft.moveSpeedUnitsPerMin }
}
