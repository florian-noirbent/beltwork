import { describe, expect, it } from 'vitest'
import { comesFromAbove } from './navItems'

describe('comesFromAbove', () => {
  it('follows the order of the menu, with the store and the account at its end', () => {
    expect(comesFromAbove('map', 'station')).toBe(true)
    expect(comesFromAbove('station', 'map')).toBe(false)
    expect(comesFromAbove('leaderboard', 'account')).toBe(false)
    expect(comesFromAbove('store', 'market')).toBe(true)
  })
})
