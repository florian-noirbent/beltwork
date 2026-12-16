import { apiRoutes } from '@beltwork/contracts'
import { describe, expect, it } from 'vitest'
import { ApiRequestError } from '../../api/errors'
import { quantityLimitRefusalOf } from './tradeErrors'

const detail = {
  message: 'at most 3',
  path: ['lines', 0],
  resource_id: 'water',
  side: 'purchase',
  quantity: 10,
  max_quantity: 3,
}

function refusal(
  code: 'hub_stock_limit' | 'trade_size_limit' | 'player_buy_limit' | 'price_moved',
) {
  return new ApiRequestError(apiRoutes.trade.commitTrip, 409, code, {
    error: code,
    details: [detail],
  })
}

describe('quantityLimitRefusalOf', () => {
  it.each(['hub_stock_limit', 'trade_size_limit', 'player_buy_limit'] as const)(
    'reads the cap and the largest quantity of each line refused with %s',
    (code) => {
      expect(quantityLimitRefusalOf(refusal(code))).toEqual({ code, details: [detail] })
    },
  )

  it('ignores every other error', () => {
    expect(quantityLimitRefusalOf(refusal('price_moved'))).toBeNull()
    expect(
      quantityLimitRefusalOf(
        new ApiRequestError(apiRoutes.trade.commitTrip, 409, 'zero_proceeds', {
          error: 'zero_proceeds',
          details: [],
        }),
      ),
    ).toBeNull()
    expect(quantityLimitRefusalOf(new Error('network'))).toBeNull()
  })
})
