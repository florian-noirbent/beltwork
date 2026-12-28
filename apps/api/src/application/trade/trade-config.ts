import type { StorageRules, TradeDockRules, TradeLine, TripLine, VipRules } from '@beltwork/domain'
import type { HubConfig, HubsConfig } from '../hub/hub-commodities.js'
import { TradeError } from './trade-errors.js'

export interface TradeConfig {
  readonly hubs: HubsConfig
  readonly tradeDock: TradeDockRules
  readonly storage: StorageRules
  readonly vip: VipRules
}

/**
 * A hub that left the config is no destination, even when its rows remain (ADR-0009, section 4).
 */
export function requireConfiguredHub(config: Pick<TradeConfig, 'hubs'>, hubId: string): HubConfig {
  const hub = config.hubs.hubs.find((candidate) => candidate.id === hubId)
  if (hub === undefined) {
    throw new TradeError('hub_not_found')
  }
  return hub
}

interface TradeLineInput {
  readonly resource_id: string
  readonly side: 'sale' | 'purchase'
  readonly quantity: number
  readonly limit_total_credits?: number
}

export function toTradeLines(lines: readonly TradeLineInput[]): TradeLine[] {
  return lines.map((line) => ({
    resourceId: line.resource_id,
    side: line.side,
    quantity: line.quantity,
    ...(line.limit_total_credits === undefined
      ? {}
      : { limitTotalCredits: line.limit_total_credits }),
  }))
}

type TripLineInput =
  | (TradeLineInput & { readonly side: 'sale' | 'purchase' })
  | { readonly side: 'deliver'; readonly contract_id: string; readonly quantity: number }

/** In the request's order. The use case of the destination refuses the lines of the other kind. */
export function toTripLines(lines: readonly TripLineInput[]): TripLine[] {
  return lines.map((line) =>
    line.side === 'deliver'
      ? { side: 'deliver', contractId: line.contract_id, quantity: line.quantity }
      : toTradeLines([line])[0],
  )
}
