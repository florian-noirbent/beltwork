import { describe, expect, it } from 'vitest'
import { asteroidAt, createDriftingAsteroids } from './stationSpace'

describe('the drifting asteroids', () => {
  it('are the same on every visit', () => {
    expect(createDriftingAsteroids()).toEqual(createDriftingAsteroids())
  })

  it('drift to the right and only jump back while out of sight', () => {
    for (const asteroid of createDriftingAsteroids()) {
      let previous = asteroidAt(asteroid, 0)
      for (let timeMs = 1000; timeMs <= 600_000; timeMs += 1000) {
        const current = asteroidAt(asteroid, timeMs)
        if (current.x < previous.x) {
          expect(previous.x).toBeGreaterThan(1.1)
          expect(current.x).toBeLessThan(-0.1)
        }
        previous = current
      }
    }
  })
})
