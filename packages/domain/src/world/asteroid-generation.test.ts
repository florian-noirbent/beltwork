import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { distanceUnits, type Point } from '../geometry/point.js'
import { isFarEnoughFromPoints } from '../map/placement.js'
import type { SpawnDistances } from '../map/spawn-rules.js'
import {
  planAsteroidBeltTopUp,
  selectWeightedTemplate,
  type AsteroidBeltTopUpInput,
  type AsteroidSpawnTemplate,
  type GeneratedAsteroid,
} from './asteroid-generation.js'

const templates: AsteroidSpawnTemplate[] = [
  { id: 'common', spawn_weight: 40, depletion_units: 1000 },
  { id: 'carbon', spawn_weight: 25, depletion_units: 900 },
  { id: 'metal', spawn_weight: 20, depletion_units: 1100 },
  { id: 'conductor', spawn_weight: 10, depletion_units: 950 },
  { id: 'rare', spawn_weight: 5, depletion_units: 1300 },
]

const distances: SpawnDistances = {
  minHubDistance: 500,
  stationOverlapRadius: 120,
  minStationToAsteroidDistance: 250,
  minAsteroidSeparation: 120,
}

/** A 10 000 unit square world with one hub, two stations and no asteroid, at a target of 50. */
function input(overrides: Partial<AsteroidBeltTopUpInput> = {}): AsteroidBeltTopUpInput {
  return {
    seed: 'belt:0',
    templates,
    worldBounds: { minX: 0, maxX: 10_000, minY: 0, maxY: 10_000 },
    distances,
    hubs: [{ x: 5_000, y: 5_000 }],
    stations: [
      { id: 'b-station', position: { x: 2_000, y: 2_000 } },
      { id: 'a-station', position: { x: 8_000, y: 8_000 } },
    ],
    asteroids: [],
    targetNonDepleted: 50,
    driftSpeed: { min: 20, max: 60 },
    stationScanGuarantee: null,
    createdStationId: null,
    ...overrides,
  }
}

const positions = (asteroids: readonly GeneratedAsteroid[]): Point[] =>
  asteroids.map((asteroid) => asteroid.position)

/** Edge included. */
const within = (points: readonly Point[], center: Point, range: number): number =>
  points.filter((point) => distanceUnits(center, point) <= range).length

describe('selectWeightedTemplate', () => {
  it('selects templates by spawn weight ranges', () => {
    expect(selectWeightedTemplate(templates, () => 0).id).toBe('common')
    expect(selectWeightedTemplate(templates, () => 0.401).id).toBe('carbon')
    expect(selectWeightedTemplate(templates, () => 0.999).id).toBe('rare')
  })

  it('refuses an empty template list', () => {
    expect(() => selectWeightedTemplate([], () => 0)).toThrow('at least one template')
  })
})

describe('planAsteroidBeltTopUp', () => {
  it('gives the same asteroids for the same seed and map, and others for another seed', () => {
    const first = planAsteroidBeltTopUp(input())
    expect(planAsteroidBeltTopUp(input())).toEqual(first)
    expect(planAsteroidBeltTopUp(input({ seed: 'belt:1' })).asteroids).not.toEqual(first.asteroids)
  })

  it('does not depend on the order the stations and asteroids are read in', () => {
    const asteroids = [
      { position: { x: 100, y: 100 }, isDepleted: false },
      { position: { x: 9_000, y: 300 }, isDepleted: true },
      { position: { x: 300, y: 9_000 }, isDepleted: false },
    ]
    const guarantee = { rangeUnits: 1_200, minAsteroids: 2, minAsteroidsAtCreation: 4 }
    const plan = input({ asteroids, stationScanGuarantee: guarantee })
    expect(
      planAsteroidBeltTopUp({
        ...plan,
        stations: [...plan.stations].reverse(),
        asteroids: [...asteroids].reverse(),
      }),
    ).toEqual(planAsteroidBeltTopUp(plan))
  })

  it('fills the asteroids that are not depleted up to the target, with full deposits', () => {
    const plan = planAsteroidBeltTopUp(
      input({
        asteroids: [
          { position: { x: 100, y: 100 }, isDepleted: false },
          { position: { x: 300, y: 100 }, isDepleted: true },
        ],
      }),
    )

    expect(plan).toMatchObject({ guaranteed: 0, stationsShort: 0, unplaced: 0 })
    expect(plan.asteroids).toHaveLength(49)
    plan.asteroids.forEach((asteroid) => {
      const template = templates.find((candidate) => candidate.id === asteroid.templateId)
      expect(asteroid.remainingUnits).toBe(template?.depletion_units)
    })
  })

  it('gives each new asteroid a drift with a speed in the range, in every direction', () => {
    const { asteroids } = planAsteroidBeltTopUp(input())
    asteroids.forEach(({ drift }) => {
      const speed = Math.hypot(drift.x, drift.y)
      expect(speed).toBeGreaterThanOrEqual(20)
      expect(speed).toBeLessThanOrEqual(60)
    })
    const quadrants = new Set(asteroids.map(({ drift }) => `${drift.x > 0} ${drift.y > 0}`))
    expect(quadrants.size).toBe(4)
  })

  it('places nothing when the belt is at or above the target', () => {
    const asteroids = [
      { position: { x: 100, y: 100 }, isDepleted: false },
      { position: { x: 300, y: 100 }, isDepleted: false },
    ]
    expect(planAsteroidBeltTopUp(input({ asteroids, targetNonDepleted: 2 }))).toEqual({
      asteroids: [],
      guaranteed: 0,
      stationsShort: 0,
      unplaced: 0,
    })
    expect(planAsteroidBeltTopUp(input({ asteroids, targetNonDepleted: 1 })).asteroids).toEqual([])
  })

  it('keeps every new asteroid inside the world and away from hubs, stations and every asteroid', async () => {
    await fc.assert(
      fc.property(
        fc.string(),
        fc.array(
          fc.record({
            position: fc.record({
              x: fc.integer({ min: 0, max: 3_000 }),
              y: fc.integer({ min: 0, max: 3_000 }),
            }),
            isDepleted: fc.boolean(),
          }),
          { maxLength: 20 },
        ),
        fc.boolean(),
        (seed, asteroids, guaranteeOn) => {
          const plan = input({
            seed,
            worldBounds: { minX: 0, maxX: 3_000, minY: 0, maxY: 3_000 },
            hubs: [{ x: 1_500, y: 1_500 }],
            stations: [
              { id: 's1', position: { x: 400, y: 400 } },
              { id: 's2', position: { x: 2_600, y: 2_600 } },
            ],
            asteroids,
            targetNonDepleted: 30,
            stationScanGuarantee: guaranteeOn
              ? { rangeUnits: 600, minAsteroids: 3, minAsteroidsAtCreation: 5 }
              : null,
          })
          const result = planAsteroidBeltTopUp(plan)
          const placed = positions(result.asteroids)
          placed.forEach((point, index) => {
            expect(point.x).toBeGreaterThanOrEqual(0)
            expect(point.x).toBeLessThanOrEqual(3_000)
            expect(point.y).toBeGreaterThanOrEqual(0)
            expect(point.y).toBeLessThanOrEqual(3_000)
            expect(Number.isInteger(point.x) && Number.isInteger(point.y)).toBe(true)
            expect(isFarEnoughFromPoints(point.x, point.y, plan.hubs, 500)).toBe(true)
            expect(
              isFarEnoughFromPoints(
                point.x,
                point.y,
                plan.stations.map((station) => station.position),
                250,
              ),
            ).toBe(true)
            const others = [
              ...asteroids.map((asteroid) => asteroid.position),
              ...placed.filter((_, otherIndex) => otherIndex !== index),
            ]
            expect(isFarEnoughFromPoints(point.x, point.y, others, 120)).toBe(true)
          })
          const live = asteroids.filter((asteroid) => !asteroid.isDepleted).length
          expect(live + placed.length + result.unplaced).toBeGreaterThanOrEqual(30)
        },
      ),
      { numRuns: 30 },
    )
  })

  it('reports the asteroids it found no room for instead of failing', () => {
    const result = planAsteroidBeltTopUp(
      input({
        worldBounds: { minX: 0, maxX: 300, minY: 0, maxY: 300 },
        hubs: [],
        stations: [],
        targetNonDepleted: 40,
      }),
    )

    expect(result.unplaced).toBeGreaterThan(0)
    expect(result.asteroids.length + result.unplaced).toBe(40)
  })

  describe('station scan guarantee', () => {
    const guarantee = { rangeUnits: 1_200, minAsteroids: 2, minAsteroidsAtCreation: 4 }

    it('places nothing near a station while the guarantee is off', () => {
      const result = planAsteroidBeltTopUp(input({ targetNonDepleted: 0 }))
      expect(result).toEqual({ asteroids: [], guaranteed: 0, stationsShort: 0, unplaced: 0 })
    })

    it('gives every station its asteroids within the range, the guarantee ones first', () => {
      const plan = input({ targetNonDepleted: 0, stationScanGuarantee: guarantee })
      const result = planAsteroidBeltTopUp(plan)

      expect(result).toMatchObject({ guaranteed: 4, stationsShort: 0, unplaced: 0 })
      expect(result.asteroids).toHaveLength(4)
      for (const station of plan.stations) {
        expect(within(positions(result.asteroids), station.position, 1_200)).toBe(2)
      }
      // The stations are served in the order of their id: `a-station` first.
      expect(
        distanceUnits(result.asteroids[0]?.position ?? { x: 0, y: 0 }, { x: 8_000, y: 8_000 }),
      ).toBeLessThanOrEqual(1_200)
    })

    it('gives more to the station just created, and to no other', () => {
      const plan = input({
        targetNonDepleted: 0,
        stationScanGuarantee: guarantee,
        createdStationId: 'a-station',
      })
      const placed = positions(planAsteroidBeltTopUp(plan).asteroids)

      expect(within(placed, { x: 8_000, y: 8_000 }, 1_200)).toBe(4)
      expect(within(placed, { x: 2_000, y: 2_000 }, 1_200)).toBe(2)
    })

    it('counts the asteroids already in range that are not depleted, and only those', () => {
      const result = planAsteroidBeltTopUp(
        input({
          targetNonDepleted: 0,
          stationScanGuarantee: guarantee,
          stations: [{ id: 's', position: { x: 2_000, y: 2_000 } }],
          asteroids: [
            { position: { x: 2_000, y: 3_200 }, isDepleted: false },
            { position: { x: 2_600, y: 2_000 }, isDepleted: true },
            { position: { x: 2_000, y: 3_201 }, isDepleted: false },
          ],
        }),
      )

      // The asteroid at exactly 1200 counts; the depleted one and the one 1201 away do not.
      expect(result.guaranteed).toBe(1)
    })

    it('counts its asteroids towards the target, and may leave the belt above it', () => {
      const atTarget = planAsteroidBeltTopUp(
        input({ targetNonDepleted: 10, stationScanGuarantee: guarantee }),
      )
      expect(atTarget).toMatchObject({ guaranteed: 4, unplaced: 0 })
      expect(atTarget.asteroids).toHaveLength(10)

      const aboveTarget = planAsteroidBeltTopUp(
        input({ targetNonDepleted: 1, stationScanGuarantee: guarantee }),
      )
      expect(aboveTarget.asteroids).toHaveLength(4)
    })

    it('counts a station whose range has no room left, and serves the next one', () => {
      const result = planAsteroidBeltTopUp(
        input({
          targetNonDepleted: 0,
          stationScanGuarantee: { rangeUnits: 1_200, minAsteroids: 1, minAsteroidsAtCreation: 1 },
          // `a-station` sits on the hub, whose keep-out disk covers its whole range.
          stations: [
            { id: 'a-station', position: { x: 5_000, y: 5_000 } },
            { id: 'b-station', position: { x: 2_000, y: 2_000 } },
          ],
          hubs: [{ x: 5_000, y: 5_000 }],
          distances: { ...distances, minHubDistance: 1_300 },
        }),
      )

      expect(result).toMatchObject({ guaranteed: 1, stationsShort: 1 })
      expect(within(positions(result.asteroids), { x: 2_000, y: 2_000 }, 1_200)).toBe(1)
    })
  })
})
