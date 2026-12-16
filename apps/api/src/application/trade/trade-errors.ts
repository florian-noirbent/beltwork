import type {
  ApiErrorDetail,
  PriceMovedDetail,
  QuantityLimitDetail,
  ZeroProceedsDetail,
} from '@beltwork/contracts'
import {
  isDeliveryLine,
  type QuantityLimitBreach,
  type QuotedTradeLine,
  type TradeLine,
  type TradeTripCommitRefusal,
  type TripLine,
  type TripRefusal,
} from '@beltwork/domain'
import { ApiError } from '../../errors/api-error.js'

/**
 * The refusals of the trade routes (`POST /v1/hubs/:hubId/quotes`, `POST /v1/trade/trips`,
 * `GET /v1/trade/trips`, and `GET /v1/hubs/:hubId/commodities/:resource/history` for its
 * `hub_not_found` and `commodity_not_traded`) as `ApiError`s, which the error handler answers
 * with their code. The domain says why a trip is refused (`tradeTripStationRefusal`,
 * `quoteTrip`, `commitTradeTrip`); this module turns its refusal into the envelope of the route
 * contract.
 */

/** A code of the trade routes that is sent without `details`. */
export type PlainTradeErrorCode =
  | 'station_not_found'
  | 'hub_not_found'
  | 'wallet_not_found'
  | 'trade_dock_required'
  | 'no_free_freighter'
  | 'cargo_capacity_exceeded'
  | 'commodity_not_traded'
  | 'insufficient_inventory'
  | 'insufficient_funds'
  | 'storage_full'
  | 'trip_mixed_destination'

/** Failure of a trade route without details, answered by the error handler with its code. */
export class TradeError extends ApiError<PlainTradeErrorCode> {}

/**
 * The error of a refusal of the station or of the wallet (`commitTradeTrip`). These codes carry
 * no details: the station's inventory and balances are the player's own, which the client reads.
 *
 * @param refusal The refusal.
 * @returns The error to throw.
 */
export function commitRefusalError(refusal: TradeTripCommitRefusal): TradeError {
  return new TradeError(refusal.code)
}

/**
 * The error of a refusal of the hub (`quoteTrip`): `commodity_not_traded`; `trade_size_limit`,
 * `player_buy_limit` or `hub_stock_limit` with one detail per refused line (its index in the
 * request and the largest quantity of its side that the cap allows); `zero_proceeds` with one
 * detail per sale line that would pay nothing; or `price_moved` with one detail per line of the
 * trip (its fresh price, and whether it is worse than the line's limit).
 *
 * @param refusal The refusal.
 * @param lines The lines of the request, in its order, for the paths of the details.
 * @returns The error to throw.
 * @throws Error for `trip_mixed_destination`: the trip commit refuses a delivery line before it
 *   quotes (`requireTradeLines`), and the quote's request schema has none, so the domain cannot
 *   return it here.
 */
export function hubRefusalError(refusal: TripRefusal, lines: readonly TradeLine[]): ApiError {
  switch (refusal.code) {
    case 'commodity_not_traded':
      return new TradeError('commodity_not_traded')
    case 'trade_size_limit':
      return quantityLimitError(
        refusal.code,
        refusal.lines,
        lines,
        (line) =>
          `a ${line.side} of ${line.quantity} ${line.resourceId} exceeds the largest line the hub takes: at most ${line.maxQuantity}`,
      )
    case 'player_buy_limit':
      return quantityLimitError(
        refusal.code,
        refusal.lines,
        lines,
        (line) =>
          `a purchase of ${line.quantity} ${line.resourceId} exceeds what you may still buy of it at this hub in the buy window: at most ${line.maxQuantity}`,
      )
    case 'hub_stock_limit':
      return quantityLimitError(
        refusal.code,
        refusal.lines,
        lines,
        (line) =>
          `a ${line.side} of ${line.quantity} ${line.resourceId} exceeds the hub's stock limit: at most ${line.maxQuantity} fit`,
      )
    case 'zero_proceeds':
      return new ApiError(
        'zero_proceeds',
        refusal.resourceIds.map((resourceId): ZeroProceedsDetail => {
          const index = lineIndex(lines, resourceId)
          const quantity = lines[index]?.quantity ?? 0
          return {
            message: `a sale of ${quantity} ${resourceId} would pay nothing once the commission is taken`,
            path: ['lines', index],
            resource_id: resourceId,
            quantity,
          }
        }),
      )
    case 'price_moved':
      return new ApiError(
        'price_moved',
        refusal.quote.lines.map((line) =>
          priceMovedDetail(line, lines, refusal.resourceIds.includes(line.resourceId)),
        ),
      )
    case 'trip_mixed_destination':
      throw new Error('a delivery line reached the pricing of a trip to a hub')
  }
}

/** The error of a refusal by a quantity cap, with one detail per refused line. */
function quantityLimitError(
  code: 'trade_size_limit' | 'player_buy_limit' | 'hub_stock_limit',
  breaches: readonly QuantityLimitBreach[],
  lines: readonly TradeLine[],
  message: (line: QuantityLimitBreach) => string,
): ApiError {
  return new ApiError(
    code,
    breaches.map((line): QuantityLimitDetail => ({
      message: message(line),
      path: ['lines', lineIndex(lines, line.resourceId)],
      resource_id: line.resourceId,
      side: line.side,
      quantity: line.quantity,
      max_quantity: line.maxQuantity,
    })),
  )
}

/** The detail of one line of a `price_moved` refusal; `moved` is the domain's verdict. */
function priceMovedDetail(
  quoted: QuotedTradeLine,
  lines: readonly TradeLine[],
  moved: boolean,
): PriceMovedDetail & ApiErrorDetail {
  const index = lineIndex(lines, quoted.resourceId)
  const limit = lines[index]?.limitTotalCredits ?? 0
  return {
    message: moved
      ? `the ${quoted.side} of ${quoted.resourceId} now totals ${quoted.totalCredits} credits, worse than its limit of ${limit}`
      : `the ${quoted.side} of ${quoted.resourceId} now totals ${quoted.totalCredits} credits, within its limit of ${limit}`,
    path: ['lines', index],
    resource_id: quoted.resourceId,
    side: quoted.side,
    quantity: quoted.quantity,
    total_credits: quoted.totalCredits,
    commission_credits: quoted.commissionCredits,
    limit_total_credits: limit,
    moved,
  }
}

/** The index of a resource's line in the request; each resource has one line. */
function lineIndex(lines: readonly TradeLine[], resourceId: string): number {
  return lines.findIndex((line) => line.resourceId === resourceId)
}

/**
 * The trade lines of a trip to a hub, or the refusal of a request that mixes in a delivery line
 * (ADR-0011, section 7). It runs before anything is read, so the refusal changes no row.
 *
 * @param lines The request's lines.
 * @returns The trade lines, in the request's order.
 * @throws TradeError `trip_mixed_destination` when a line is a delivery.
 */
export function requireTradeLines(lines: readonly TripLine[]): TradeLine[] {
  const trades = lines.filter((line): line is TradeLine => !isDeliveryLine(line))
  if (trades.length !== lines.length) {
    throw new TradeError('trip_mixed_destination')
  }
  return trades
}
