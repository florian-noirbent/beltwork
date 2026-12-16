import type { Point } from '../geometry/point.js'
import { findConstrainedPoint, type Random01, type WorldBounds } from '../map/placement.js'
import { asteroidSpawnRules, type SpawnDistances } from '../map/spawn-rules.js'
import { seededRandom01 } from '../random/seeded.js'
import { isInScanArea } from '../scanner/range.js'

/**
 * Asteroid generation of the shared belt (roadmap item `P5-04`). A top-up brings the asteroids
 * that are not depleted up to the target of `gameconfig/map.json`, and first, when the station scan
 * guarantee is on, places asteroids within the level 1 scan range of every station that has too
 * few. Every draw comes from `seededRandom01` of the top-up's seed, so the same seed and the same
 * belt give the same new asteroids. The world bootstrap and the world-scoped belt event both call
 * {@link planAsteroidBeltTopUp}.
 */

/** Random positions tried for one asteroid before the placement gives up on it. */
export const MAX_POSITION_ATTEMPTS_PER_ASTEROID = 5_000

/** The template fields that generation reads, as `asteroids.json` names them. */
export type AsteroidSpawnTemplate = {
  readonly id: string
  readonly spawn_weight: number
  readonly depletion_units: number
}

/** A new asteroid: a template, a whole-number position and a full deposit. */
export type GeneratedAsteroid = {
  readonly templateId: string
  readonly position: Point
  /** The template's `depletion_units`. */
  readonly remainingUnits: number
  /** `<top-up seed>:<index>`, the index counting the asteroids of the top-up from 0. */
  readonly seed: string
}

/** An asteroid already on the map. A depleted one still keeps new asteroids at a distance. */
export type BeltAsteroid = {
  readonly position: Point
  readonly isDepleted: boolean
}

/** A station on the map. */
export type BeltStation = {
  /** Orders the stations, so the result does not depend on the order they were read in. */
  readonly id: string
  readonly position: Point
}

/**
 * The station scan guarantee, when it is on: every station keeps `minAsteroids` asteroids that
 * are not depleted within `rangeUnits` of its position, edge included.
 */
export type StationScanGuaranteeRule = {
  /** The level 1 scan range (`levelOneScanRangeUnits`), in map units. */
  readonly rangeUnits: number
  readonly minAsteroids: number
}

/** What a top-up reads: the config values, the seed and the map as it is. */
export type AsteroidBeltTopUpInput = {
  /** Seeds every draw of the top-up (`seededRandom01`). */
  readonly seed: string
  /** At least one template. */
  readonly templates: readonly AsteroidSpawnTemplate[]
  readonly worldBounds: WorldBounds
  /** Minimum distances of the map config. A new asteroid reads all but `stationOverlapRadius`. */
  readonly distances: SpawnDistances
  readonly hubs: readonly Point[]
  readonly stations: readonly BeltStation[]
  /** Every asteroid on the map, depleted or not. */
  readonly asteroids: readonly BeltAsteroid[]
  /** `target_non_depleted_asteroids`. */
  readonly targetNonDepleted: number
  /** The station scan guarantee, or `null` when it is off. */
  readonly stationScanGuarantee: StationScanGuaranteeRule | null
}

/** The outcome of {@link planAsteroidBeltTopUp}. */
export type AsteroidBeltTopUp = {
  /** The new asteroids, those of the guarantee first, in the order they were placed. */
  readonly asteroids: readonly GeneratedAsteroid[]
  /** How many of them the station scan guarantee placed. */
  readonly guaranteed: number
  /** Stations still below the guarantee, because their range had no room left for an asteroid. */
  readonly stationsShort: number
  /** Asteroids still missing from the target, because the world had no room left for them. */
  readonly unplaced: number
}

/**
 * Picks a template with a probability proportional to its `spawn_weight`.
 *
 * @param templates Candidate templates, at least one.
 * @param random01 Source of randomness in `[0, 1)`, drawn once.
 * @returns The selected template.
 * @throws Error when `templates` is empty, which the config schema refuses.
 */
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
 * Plans a top-up of the belt. Pure: it changes nothing and returns the asteroids to create.
 *
 * 1. Station scan guarantee, when it is on: for each station in the order of its id, while fewer
 *    than `minAsteroids` asteroids that are not depleted, the new ones included, lie within
 *    `rangeUnits` of it, it places one more in that disk. A station whose disk has no room left
 *    is counted in `stationsShort` and the next one is served.
 * 2. Target: it places new asteroids anywhere in the world until the asteroids that are not
 *    depleted, the new ones included, reach `targetNonDepleted`. When one finds no position, it
 *    stops and counts the rest in `unplaced`. The guarantee can leave the belt above the target,
 *    and then this step places nothing.
 *
 * Each new asteroid draws its template (`selectWeightedTemplate`), then positions until one meets
 * `asteroidSpawnRules` (away from the hubs, from every station and from every asteroid, depleted,
 * existing or new), at most {@link MAX_POSITION_ATTEMPTS_PER_ASTEROID} of them. With the same seed
 * and the same map, the result is the same, whatever order the stations and asteroids come in.
 *
 * @param input Config values, seed and map.
 * @returns The new asteroids and what could not be placed.
 */
export function planAsteroidBeltTopUp(input: AsteroidBeltTopUpInput): AsteroidBeltTopUp {
  const random01 = seededRandom01(input.seed)
  const stationPoints = input.stations.map((station) => station.position)
  const occupied: Point[] = input.asteroids.map((asteroid) => asteroid.position)
  const live: Point[] = input.asteroids
    .filter((asteroid) => !asteroid.isDepleted)
    .map((asteroid) => asteroid.position)
  const placed: GeneratedAsteroid[] = []

  /** Places one asteroid, in the disk when one is given, and says whether it found room. */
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
      remainingUnits: template.depletion_units,
      seed: `${input.seed}:${String(placed.length)}`,
    })
    return true
  }

  let stationsShort = 0
  const guarantee = input.stationScanGuarantee
  if (guarantee !== null) {
    for (const station of [...input.stations].sort(compareIds)) {
      const area = { center: station.position, rangeUnits: guarantee.rangeUnits }
      let inRange = live.filter((position) => isInScanArea(area, position)).length
      while (inRange < guarantee.minAsteroids) {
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

/** Orders stations by id, in UTF-16 code unit order, which every platform shares. */
function compareIds(a: BeltStation, b: BeltStation): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}
