import {
  hubStockLimitErrorSchema,
  priceMovedErrorSchema,
  type PriceMovedDetail,
  type QuantityLimitDetail,
} from '@beltwork/contracts'
import { ApiRequestError } from '../../api/errors'

const QUANTITY_LIMIT_SCHEMAS = {
  hub_stock_limit: hubStockLimitErrorSchema,
} as const

export type QuantityLimitCode = keyof typeof QUANTITY_LIMIT_SCHEMAS

type QuantityLimitRefusal = {
  readonly code: QuantityLimitCode
  readonly details: QuantityLimitDetail[]
}

function isQuantityLimitCode(code: string | null): code is QuantityLimitCode {
  return code !== null && Object.hasOwn(QUANTITY_LIMIT_SCHEMAS, code)
}

export function priceMovedDetailsOf(error: unknown): PriceMovedDetail[] | null {
  if (!(error instanceof ApiRequestError) || error.code !== 'price_moved') {
    return null
  }
  const parsed = priceMovedErrorSchema.safeParse(error.body)
  return parsed.success ? parsed.data.details : null
}

/** With the largest quantity the cap allows for each line. */
export function quantityLimitRefusalOf(error: unknown): QuantityLimitRefusal | null {
  if (!(error instanceof ApiRequestError) || !isQuantityLimitCode(error.code)) {
    return null
  }
  const parsed = QUANTITY_LIMIT_SCHEMAS[error.code].safeParse(error.body)
  return parsed.success ? { code: error.code, details: parsed.data.details } : null
}
