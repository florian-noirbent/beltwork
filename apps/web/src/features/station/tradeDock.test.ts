import { describe, expect, it } from 'vitest'
import { hasBuiltTradeDock, TRADE_DOCK_BUILDING_TYPE, tradeDockLevelOf } from './tradeDock'

describe('hasBuiltTradeDock', () => {
  it('counts a Trade Dock at level 1 or more, upgrading or not', () => {
    expect(hasBuiltTradeDock([{ type: TRADE_DOCK_BUILDING_TYPE, level: 1 }])).toBe(true)
    expect(hasBuiltTradeDock([{ type: TRADE_DOCK_BUILDING_TYPE, level: 3 }])).toBe(true)
  })

  it('does not count a Trade Dock under construction or another building', () => {
    expect(hasBuiltTradeDock([{ type: TRADE_DOCK_BUILDING_TYPE, level: 0 }])).toBe(false)
    expect(hasBuiltTradeDock([{ type: 'storage', level: 4 }])).toBe(false)
    expect(hasBuiltTradeDock([])).toBe(false)
  })
})

describe('tradeDockLevelOf', () => {
  it('gives the level of the Trade Dock, and zero without a built one', () => {
    expect(
      tradeDockLevelOf([
        { type: 'storage', level: 7 },
        { type: TRADE_DOCK_BUILDING_TYPE, level: 5 },
      ]),
    ).toBe(5)
    expect(tradeDockLevelOf([{ type: TRADE_DOCK_BUILDING_TYPE, level: 0 }])).toBe(0)
    expect(tradeDockLevelOf([])).toBe(0)
  })
})
