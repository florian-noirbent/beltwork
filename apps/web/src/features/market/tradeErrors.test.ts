import { apiRoutes } from '@beltwork/contracts'
import { describe, expect, it } from 'vitest'
import { ApiRequestError } from '../../api/errors'
import { quantityLimitDetailsOf } from './tradeErrors'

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

describe('quantityLimitDetailsOf', () => {
  it.each(['hub_stock_limit', 'trade_size_limit', 'player_buy_limit'] as const)(
    'reads the largest quantity of each line refused with %s',
    (code) => {
      expect(quantityLimitDetailsOf(refusal(code))).toEqual([detail])
    },
  )

  it('ignores every other error', () => {
    expect(quantityLimitDetailsOf(refusal('price_moved'))).toBeNull()
    expect(
      quantityLimitDetailsOf(
        new ApiRequestError(apiRoutes.trade.commitTrip, 409, 'zero_proceeds', {
          error: 'zero_proceeds',
          details: [],
        }),
      ),
    ).toBeNull()
    expect(quantityLimitDetailsOf(new Error('network'))).toBeNull()
  })
})
