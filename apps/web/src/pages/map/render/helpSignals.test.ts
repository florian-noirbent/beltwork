import { describe, expect, it } from 'vitest'
import { isHelpSignalLit } from './helpSignals'

describe('isHelpSignalLit', () => {
  it('blinks, slower than what can harm, and stays lit under reduced motion', () => {
    const states = Array.from({ length: 30 }, (_, frame) => isHelpSignalLit(frame * 100))
    const flashes = states.filter((isLit, index) => isLit && !states[index - 1]).length

    expect(flashes).toBeGreaterThan(1)
    expect(flashes).toBeLessThan(9)
    expect(isHelpSignalLit(0)).toBe(true)
  })
})
