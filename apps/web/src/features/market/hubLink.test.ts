import { describe, expect, it } from 'vitest'
import { MARKET_HUB_PARAM, marketHubPath } from './hubLink'

describe('marketHubPath', () => {
  it('names the hub in the query parameter the market page reads', () => {
    expect(marketHubPath('ares_depot')).toBe('/market?hub=ares_depot')
    expect(new URLSearchParams(marketHubPath('a hub&1').split('?')[1]).get(MARKET_HUB_PARAM)).toBe(
      'a hub&1',
    )
  })
})
