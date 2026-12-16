import {
  hubStockLimitErrorSchema,
  priceMovedErrorSchema,
  type HubStockLimitDetail,
  type PriceMovedDetail,
} from '@beltwork/contracts'
import { ApiRequestError } from '../../api/errors'

/**
 * Reads the details of the two trade refusals that the trip builder answers itself, from an error
 * thrown by a quote or a commit.
 */

/**
 * The fresh price of every line of a trip refused with `409 price_moved`.
 *
 * @param error Anything caught from a commit.
 * @returns The details, one per line in request order, or `null` for any other error.
 */
export function priceMovedDetailsOf(error: unknown): PriceMovedDetail[] | null {
  if (!(error instanceof ApiRequestError) || error.code !== 'price_moved') {
    return null
  }
  const parsed = priceMovedErrorSchema.safeParse(error.body)
  return parsed.success ? parsed.data.details : null
}

/**
 * The lines a hub refused with `409 hub_stock_limit`, each with the largest quantity that fits.
 *
 * @param error Anything caught from a quote or a commit.
 * @returns The details, or `null` for any other error.
 */
export function hubStockLimitDetailsOf(error: unknown): HubStockLimitDetail[] | null {
  if (!(error instanceof ApiRequestError) || error.code !== 'hub_stock_limit') {
    return null
  }
  const parsed = hubStockLimitErrorSchema.safeParse(error.body)
  return parsed.success ? parsed.data.details : null
}
