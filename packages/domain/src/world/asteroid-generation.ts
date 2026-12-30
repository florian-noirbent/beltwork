import type { Point } from '../geometry/point.js'
import { drawDrift, type DriftSpeedRange, type DriftVelocity } from '../map/drift.js'
import { findConstrainedPoint, type Random01, type WorldBounds } from '../map/placement.js'
import { asteroidSpawnRules, type SpawnDistances } from '../map/spawn-rules.js'
import { seededRandom01 } from '../random/seeded.js'
import { isInScanArea } from '../scanner/range.js'

/**
 * Asteroid generation of the shared belt. Every draw comes from `seededRandom01` of the top-up's
 * seed, so the same seed and belt give the same new asteroids.
 */

const MAX_POSITION_ATTEMPTS_PER_ASTEROID = 5_000

/** The template fields that generation reads, as `asteroids.json` names them. */
export type AsteroidSpawnTemplate = {
  readonly id: string
  readonly spawn_weight: number
  readonly depletion_units: number
}

/** A new asteroid: a template, a whole-number position, a drift and a full deposit. */
export type GeneratedAsteroid = {
  readonly templateId: string
  readonly position: Point
  readonly drift: DriftVelocity
  readonly remainingUnits: number
}

/** A depleted one still keeps new asteroids at a distance. */
type BeltAsteroid = {
  readonly position: Point
  readonly isDepleted: boolean
}

type BeltStation = {
  /** Orders the stations, so the result does not depend on the read order. */
  readonly id: string
  readonly position: Point
}

/**
 * Every station keeps `minAsteroids` asteroids that are not depleted within `rangeUnits`, edge
 * included. The one just created starts with `minAsteroidsAtCreation`.
 */
export type StationScanGuaranteeRule = {
  readonly rangeUnits: number
  readonly minAsteroids: number
  readonly minAsteroidsAtCreation: number
}

export type AsteroidBeltTopUpInput = {
  readonly seed: string
  /** At least one template. */
  readonly templates: readonly AsteroidSpawnTemplate[]
  readonly worldBounds: WorldBounds
  /** A new asteroid reads all but `stationOverlapRadius`. */
  readonly distances: SpawnDistances
  readonly hubs: readonly Point[]
  readonly stations: readonly BeltStation[]
  readonly asteroids: readonly BeltAsteroid[]
  readonly targetNonDepleted: number
  readonly driftSpeed: DriftSpeedRange
  /** `null` when it is off. */
  readonly stationScanGuarantee: StationScanGuaranteeRule | null
  /** The station whose creation asked for this top-up, or `null`. */
  readonly createdStationId: string | null
}

type AsteroidBeltTopUp = {
  /** Those of the station scan guarantee come first. */
  readonly asteroids: readonly GeneratedAsteroid[]
  readonly guaranteed: number
  /** Stations still below the guarantee, because their range had no room left. */
  readonly stationsShort: number
  /** Asteroids still missing from the target, because the world had no room left. */
  readonly unplaced: number
}

export function selectWeightedTemplate(
  templates: readonly AsteroidSpawnTemplate[],
  random01: Random01,
): AsteroidSpawnTemplate {
  const last = templates.at(-1)
  if (last === undefined) {
    throw new Error('selectWeightedTemplate needs at least one template')
  }
  const totalWeight = templates.reduce((sum, template) => sum + template.spawn_weight, 0)
  const pick = random01() * totalWeight
  let cumulative = 0
  for (const template of templates) {
    cumulative += template.spawn_weight
    if (pick <= cumulative) {
      return template
    }
  }
  return last
}

/**
 * Plans a top-up of the belt. It first gives every station its guaranteed asteroids in scan range,
 * then places asteroids anywhere until `targetNonDepleted` is reached. The same seed and map give
 * the same result, whatever order the stations and asteroids come in.
 */
export function planAsteroidBeltTopUp(input: AsteroidBeltTopUpInput): AsteroidBeltTopUp {
  const random01 = seededRandom01(input.seed)
  const stationPoints = input.stations.map((station) => station.position)
  const occupied: Point[] = input.asteroids.map((asteroid) => asteroid.position)
  const live: Point[] = input.asteroids
    .filter((asteroid) => !asteroid.isDepleted)
    .map((asteroid) => asteroid.position)
  const placed: GeneratedAsteroid[] = []

  const placeOne = (within?: { center: Point; radius: number }): boolean => {
    const template = selectWeightedTemplate(input.templates, random01)
    const position = findConstrainedPoint({
      worldBounds: input.worldBounds,
      maxAttempts: MAX_POSITION_ATTEMPTS_PER_ASTEROID,
      rules: asteroidSpawnRules(input.distances, {
        hubs: input.hubs,
        stations: stationPoints,
        asteroids: occupied,
      }),
      within,
      random01,
    })
    if (position === null) {
      return false
    }
    occupied.push(position)
    live.push(position)
    placed.push({
      templateId: template.id,
      position,
      drift: drawDrift(input.driftSpeed, random01),
      remainingUnits: template.depletion_units,
    })
    return true
  }

  let stationsShort = 0
  const guarantee = input.stationScanGuarantee
  if (guarantee !== null) {
    for (const station of [...input.stations].sort(compareIds)) {
      const minAsteroids =
        station.id === input.createdStationId
          ? guarantee.minAsteroidsAtCreation
          : guarantee.minAsteroids
      const area = { center: station.position, rangeUnits: guarantee.rangeUnits }
      let inRange = live.filter((position) => isInScanArea(area, position)).length
      while (inRange < minAsteroids) {
        if (!placeOne({ center: station.position, radius: guarantee.rangeUnits })) {
          stationsShort += 1
          break
        }
        inRange += 1
      }
    }
  }
  const guaranteed = placed.length

  const missing = Math.max(input.targetNonDepleted - live.length, 0)
  let unplaced = 0
  for (let index = 0; index < missing; index += 1) {
    if (!placeOne()) {
      unplaced = missing - index
      break
    }
  }

  return { asteroids: placed, guaranteed, stationsShort, unplaced }
}

function compareIds(a: BeltStation, b: BeltStation): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}
