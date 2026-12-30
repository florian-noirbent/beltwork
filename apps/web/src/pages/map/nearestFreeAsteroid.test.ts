import { describe, expect, it } from 'vitest'
import type { MapAsteroid } from '../../types/app'
import { nearestFreeAsteroid } from './nearestFreeAsteroid'

const asteroid = (id: string, x: number, overrides: Partial<MapAsteroid> = {}): MapAsteroid => ({
  id,
  x,
  y: 0,
  drift: { x: 0, y: 0 },
  isScanned: false,
  inScanRange: true,
  ...overrides,
})

describe('nearestFreeAsteroid', () => {
  it('skips the ones out of range and the ones where a rig mines', () => {
    const asteroids = [
      asteroid('far', 90),
      asteroid('taken', 10, { occupiedUntilMs: 5 }),
      asteroid('unreachable', 20, { inScanRange: false }),
      asteroid('near', -40),
    ]
    expect(nearestFreeAsteroid(asteroids, { x: 0, y: 0 })?.id).toBe('near')
    expect(nearestFreeAsteroid([], { x: 0, y: 0 })).toBeNull()
    expect(nearestFreeAsteroid(asteroids, null)).toBeNull()
  })
})
