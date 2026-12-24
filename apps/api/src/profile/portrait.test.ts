import { COMMANDER_PORTRAIT_COUNT } from '@beltwork/contracts'
import { describe, expect, it } from 'vitest'
import { commanderPortrait, defaultCommanderPortrait } from './portrait.js'

describe('commander portraits', () => {
  it('gives every player id the same portrait each time, within the range', () => {
    const id = '7b0c3a52-3f0e-4d5a-9a43-2c1f6f0f7d11'
    expect(defaultCommanderPortrait(id)).toBe(defaultCommanderPortrait(id))
    for (let index = 0; index < 500; index += 1) {
      const portrait = defaultCommanderPortrait(`player-${index}`)
      expect(portrait).toBeGreaterThanOrEqual(1)
      expect(portrait).toBeLessThanOrEqual(COMMANDER_PORTRAIT_COUNT)
    }
  })

  it('spreads players over every portrait', () => {
    const seen = new Set(
      Array.from({ length: 1000 }, () => defaultCommanderPortrait(crypto.randomUUID())),
    )
    expect(seen.size).toBe(COMMANDER_PORTRAIT_COUNT)
  })

  it('keeps the portrait the player picked', () => {
    expect(commanderPortrait('any-player', 5)).toBe(5)
    expect(commanderPortrait('any-player', null)).toBe(defaultCommanderPortrait('any-player'))
  })
})
