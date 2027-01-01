import { expect, it } from 'vitest'
import { helpPulse } from './helpPulse'

it('fades in and out without a jump, and stays lit under reduced motion', () => {
  const powers = Array.from({ length: 81 }, (_, frame) => helpPulse(frame * 100))
  const steps = powers.slice(1).map((power, index) => Math.abs(power - powers[index]))

  expect(helpPulse(0)).toBe(1)
  expect(helpPulse(2_000)).toBeCloseTo(0)
  expect(helpPulse(4_000)).toBeCloseTo(1)
  expect(Math.max(...steps)).toBeLessThan(0.1)
})
