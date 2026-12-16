import type { StorageRules, TradeDockRules, TradeLine } from '@beltwork/domain'
import type { HubConfig, HubsConfig } from '../hub/hub-commodities.js'
import { TradeError } from './trade-errors.js'

/** The game config the trade use cases read, built once at boot. */
export interface TradeConfig {
  /** `gameconfig/hubs.json`: the hubs, their positions and the commodities they list. */
  readonly hubs: HubsConfig
  /** The Trade Dock: its freighter, freighter slots and commission (`tradeDockRulesFromCatalog`). */
  readonly tradeDock: TradeDockRules
  /** Unit volumes and storage capacity, for the storage check of a purchase. */
  readonly storage: StorageRules
}

/**
 * Finds a hub in the config. A hub that left the config is no destination, even when its rows
 * remain (ADR-0009, section 4), and has no price history to show.
 *
 * @param config The trade config, or any value that holds `hubs.json`.
 * @param hubId The hub of the request.
 * @returns The hub's config.
 * @throws TradeError `hub_not_found` when the config has no such hub.
 */
export function requireConfiguredHub(config: Pick<TradeConfig, 'hubs'>, hubId: string): HubConfig {
  const hub = config.hubs.hubs.find((candidate) => candidate.id === hubId)
  if (hub === undefined) {
    throw new TradeError('hub_not_found')
  }
  return hub
}

/** One line of a trade request, as the HTTP layer parsed it. */
export interface TradeLineInput {
  readonly resource_id: string
  readonly side: 'sale' | 'purchase'
  readonly quantity: number
  readonly limit_total_credits?: number
}

/**
 * The lines of a request in the domain's form, in the request's order.
 *
 * @param lines The parsed lines.
 * @returns The trade lines, with their limit when the request gave one.
 */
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
