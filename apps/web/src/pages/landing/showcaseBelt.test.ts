import { describe, expect, it } from 'vitest'
import { beltRoutes, craftPosition } from './showcaseBelt'

describe('craftPosition', () => {
  const route = { ...beltRoutes[0], from: { x: 0, y: 0 }, to: { x: 1, y: 0.5 }, phase: 0 }

  it('flies out for half the period and back for the other half', () => {
    const at = (share: number) => craftPosition(route, route.periodMs * share)
    expect(at(0)).toEqual({ x: 0, y: 0 })
    expect(at(0.25)).toEqual({ x: 0.5, y: 0.25 })
    expect(at(0.5)).toEqual({ x: 1, y: 0.5 })
    expect(at(0.75)).toEqual({ x: 0.5, y: 0.25 })
  })
})
