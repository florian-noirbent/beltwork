import {
  hubStockLimitErrorSchema,
  playerBuyLimitErrorSchema,
  priceMovedErrorSchema,
  tradeSizeLimitErrorSchema,
  type PriceMovedDetail,
  type QuantityLimitDetail,
} from '@beltwork/contracts'
import { ApiRequestError } from '../../api/errors'

/**
 * Reads the details of the trade refusals that the trip builder answers itself, from an error
 * thrown by a quote or a commit.
 */

/** The refusals by a quantity cap, each with the schema of its body. */
const QUANTITY_LIMIT_SCHEMAS = {
  hub_stock_limit: hubStockLimitErrorSchema,
  trade_size_limit: tradeSizeLimitErrorSchema,
  player_buy_limit: playerBuyLimitErrorSchema,
} as const

/** The code of a refusal by a quantity cap: it names the cap that refused the lines. */
export type QuantityLimitCode = keyof typeof QUANTITY_LIMIT_SCHEMAS

/** A refusal by a quantity cap: the cap, and the lines it refused. */
export type QuantityLimitRefusal = {
  readonly code: QuantityLimitCode
  readonly details: QuantityLimitDetail[]
}

/** Whether an error code is one of the refusals by a quantity cap. */
function isQuantityLimitCode(code: string | null): code is QuantityLimitCode {
  return code !== null && Object.hasOwn(QUANTITY_LIMIT_SCHEMAS, code)
}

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
 * The lines refused by a quantity cap, each with the largest quantity the cap allows: the hub's
 * stock limits (`409 hub_stock_limit`), the largest line of a commodity (`409 trade_size_limit`) or
 * what the player may still buy of it in the buy window (`409 player_buy_limit`, ADR-0013).
 *
 * @param error Anything caught from a quote or a commit.
 * @returns The cap that refused and the details, or `null` for any other error.
 */
export function quantityLimitRefusalOf(error: unknown): QuantityLimitRefusal | null {
  if (!(error instanceof ApiRequestError) || !isQuantityLimitCode(error.code)) {
    return null
  }
  const parsed = QUANTITY_LIMIT_SCHEMAS[error.code].safeParse(error.body)
  return parsed.success ? { code: error.code, details: parsed.data.details } : null
}
