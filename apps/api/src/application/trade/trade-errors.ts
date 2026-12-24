import type {
  ApiErrorDetail,
  PriceMovedDetail,
  QuantityLimitDetail,
  ZeroProceedsDetail,
} from '@beltwork/contracts'
import {
  isDeliveryLine,
  type QuotedTradeLine,
  type TradeLine,
  type TradeTripCommitRefusal,
  type TripLine,
  type TripRefusal,
} from '@beltwork/domain'
import { ApiError } from '../../errors/api-error.js'

/** Sent without `details`. */
type PlainTradeErrorCode =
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

export class TradeError extends ApiError<PlainTradeErrorCode> {}

/** No details: the client reads the station's inventory and balances itself. */
export function commitRefusalError(refusal: TradeTripCommitRefusal): TradeError {
  return new TradeError(refusal.code)
}

/** The details name each line by its index in the request. */
export function hubRefusalError(refusal: TripRefusal, lines: readonly TradeLine[]): ApiError {
  switch (refusal.code) {
    case 'commodity_not_traded':
      return new TradeError('commodity_not_traded')
    case 'hub_stock_limit':
      return new ApiError(
        'hub_stock_limit',
        refusal.lines.map((line): QuantityLimitDetail => ({
          message: `a ${line.side} of ${line.quantity} ${line.resourceId} exceeds the hub's stock limit: at most ${line.maxQuantity} fit`,
          path: ['lines', lineIndex(lines, line.resourceId)],
          resource_id: line.resourceId,
          side: line.side,
          quantity: line.quantity,
          max_quantity: line.maxQuantity,
        })),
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

function lineIndex(lines: readonly TradeLine[], resourceId: string): number {
  return lines.findIndex((line) => line.resourceId === resourceId)
}

/** Runs before anything is read, so the refusal changes no row. */
export function requireTradeLines(lines: readonly TripLine[]): TradeLine[] {
  const trades = lines.filter((line): line is TradeLine => !isDeliveryLine(line))
  if (trades.length !== lines.length) {
    throw new TradeError('trip_mixed_destination')
  }
  return trades
}
