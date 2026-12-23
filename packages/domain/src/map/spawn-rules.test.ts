import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { Point } from '../geometry/point.js'
import { seededRandom01 } from '../random/seeded.js'
import { findConstrainedPoint, findPointWithFallback, isFarEnoughFromPoints } from './placement.js'
import {
  asteroidSpawnRules,
  stationSpawnBounds,
  stationSpawnRules,
  type SpawnDistances,
} from './spawn-rules.js'

const distances: SpawnDistances = {
  minHubDistance: 500,
  stationOverlapRadius: 120,
  minStationToAsteroidDistance: 250,
  minAsteroidSeparation: 80,
}

const occupied = {
  hubs: [{ x: 1, y: 1 }],
  stations: [{ x: 2, y: 2 }],
  asteroids: [{ x: 3, y: 3 }],
}

describe('spawn rules', () => {
  it('requires the hub distance for a station and lets the fallback drop the others', () => {
    expect(stationSpawnRules(distances, occupied)).toEqual({
      requiredRules: [{ points: occupied.hubs, minDistance: 500 }],
      rules: [
        { points: occupied.stations, minDistance: 120 },
        { points: occupied.asteroids, minDistance: 250 },
      ],
    })
  })

  it('moves every side of the station area inwards by the border distance', () => {
    const world = { minX: -100, maxX: 900, minY: 0, maxY: 2_000 }
    expect(stationSpawnBounds(world, 150)).toEqual({ minX: 50, maxX: 750, minY: 150, maxY: 1_850 })
    expect(stationSpawnBounds(world, 0)).toEqual(world)
  })

  it('keeps the border distance in the fallback, which drops the station and asteroid distances', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 500 }), seedArbitrary, (border, seed) => {
        const { point, usedFallback } = findPointWithFallback({
          worldBounds: stationSpawnBounds(worldBounds, border),
          maxAttempts: MAX_ATTEMPTS,
          // The asteroid at the centre keeps stations out of the whole world.
          ...stationSpawnRules(
            { ...distances, minHubDistance: 0, minStationToAsteroidDistance: WORLD_SIZE },
            { hubs: [], stations: [], asteroids: [{ x: WORLD_SIZE / 2, y: WORLD_SIZE / 2 }] },
          ),
          random01: seededRandom01(seed),
        })
        expect(usedFallback).toBe(true)
        for (const coordinate of [point.x, point.y]) {
          expect(coordinate).toBeGreaterThanOrEqual(border)
          expect(coordinate).toBeLessThanOrEqual(WORLD_SIZE - border)
        }
      }),
    )
  })

  it('keeps an asteroid away from hubs, stations and other asteroids', () => {
    expect(asteroidSpawnRules(distances, occupied)).toEqual([
      { points: occupied.hubs, minDistance: 500 },
      { points: occupied.stations, minDistance: 250 },
      { points: occupied.asteroids, minDistance: 80 },
    ])
  })
})

const WORLD_SIZE = 2_000
const worldBounds = { minX: 0, maxX: WORLD_SIZE, minY: 0, maxY: WORLD_SIZE }

/**
 * Placement attempts in the properties. The hub disks hold at most half of the world's positions
 * (as the config check `hub-distance-leaves-room` requires), so the fallback fails with a
 * probability of at most `2^-200`.
 */
const MAX_ATTEMPTS = 200

const worldPointArbitrary: fc.Arbitrary<Point> = fc.record({
  x: fc.integer({ min: 0, max: WORLD_SIZE }),
  y: fc.integer({ min: 0, max: WORLD_SIZE }),
})

/**
 * Hubs and a hub distance that the config check `hub-distance-leaves-room` accepts: the disks,
 * widened by half a grid cell diagonal, have areas that add up to at most half of the world's
 * whole-number positions.
 */
const hubsArbitrary = fc
  .array(worldPointArbitrary, { minLength: 1, maxLength: 4 })
  .chain((hubs) => {
    const worldPositions = (WORLD_SIZE + 1) * (WORLD_SIZE + 1)
    const largestRadius = Math.floor(
      Math.sqrt((0.5 * worldPositions) / (hubs.length * Math.PI)) - Math.SQRT1_2,
    )
    return fc.record({
      hubs: fc.constant(hubs),
      minHubDistance: fc.integer({ min: 0, max: largestRadius }),
    })
  })

const otherDistancesArbitrary = fc.record({
  stationOverlapRadius: fc.integer({ min: 0, max: 2_000 }),
  minStationToAsteroidDistance: fc.integer({ min: 0, max: 2_000 }),
  minAsteroidSeparation: fc.integer({ min: 0, max: 2_000 }),
})

const occupiedPointsArbitrary = fc.array(worldPointArbitrary, { maxLength: 30 })

/** Seed of `seededRandom01`, so that a failing case replays. */
const seedArbitrary = fc.string()

function expectFarFromHubs(point: Point, hubs: readonly Point[], minHubDistance: number): void {
  for (const hub of hubs) {
    expect(Math.hypot(point.x - hub.x, point.y - hub.y)).toBeGreaterThanOrEqual(minHubDistance)
  }
}

describe('spawn rule properties', () => {
  it('places every station at least min_hub_distance from every hub, even in the fallback', () => {
    fc.assert(
      fc.property(
        hubsArbitrary,
        otherDistancesArbitrary,
        occupiedPointsArbitrary,
        occupiedPointsArbitrary,
        seedArbitrary,
        ({ hubs, minHubDistance }, others, stations, asteroids, seed) => {
          const { requiredRules, rules } = stationSpawnRules(
            { minHubDistance, ...others },
            { hubs, stations, asteroids },
          )
          const { point, usedFallback } = findPointWithFallback({
            worldBounds,
            maxAttempts: MAX_ATTEMPTS,
            requiredRules,
            rules,
            random01: seededRandom01(seed),
          })
          expectFarFromHubs(point, hubs, minHubDistance)
          if (!usedFallback) {
            expect(
              isFarEnoughFromPoints(point.x, point.y, stations, others.stationOverlapRadius),
            ).toBe(true)
          }
        },
      ),
    )
  })

  it('places every asteroid at least min_hub_distance from every hub', () => {
    fc.assert(
      fc.property(
        hubsArbitrary,
        otherDistancesArbitrary,
        occupiedPointsArbitrary,
        occupiedPointsArbitrary,
        seedArbitrary,
        ({ hubs, minHubDistance }, others, stations, asteroids, seed) => {
          const point = findConstrainedPoint({
            worldBounds,
            maxAttempts: MAX_ATTEMPTS,
            rules: asteroidSpawnRules({ minHubDistance, ...others }, { hubs, stations, asteroids }),
            random01: seededRandom01(seed),
          })
          if (point === null) {
            return
          }
          expectFarFromHubs(point, hubs, minHubDistance)
          expect(
            isFarEnoughFromPoints(point.x, point.y, stations, others.minStationToAsteroidDistance),
          ).toBe(true)
          expect(
            isFarEnoughFromPoints(point.x, point.y, asteroids, others.minAsteroidSeparation),
          ).toBe(true)
        },
      ),
    )
  })
})
