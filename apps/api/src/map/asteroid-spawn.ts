import { randomUUID } from 'node:crypto'
import type { AsteroidTemplate as CatalogAsteroidTemplate } from '@beltwork/game-config'
import {
  asteroidSpawnRules,
  findConstrainedPoint,
  type Point,
  type SpawnDistances,
  type WorldBounds,
} from '@beltwork/domain'

/** Placement attempts per asteroid before `buildAsteroidSpawnBatch` gives up. */
const MAX_POSITION_ATTEMPTS_PER_ASTEROID = 5_000

/** The template fields that spawning reads. */
export type AsteroidTemplate = Pick<
  CatalogAsteroidTemplate,
  'id' | 'spawn_weight' | 'depletion_units'
>

/** One new asteroid, in the shape of an `asteroid` row insert. */
export type AsteroidSpawnRow = {
  templateId: string
  x: number
  y: number
  remainingUnits: number
  seed: string
  isDepleted: false
}

export type AsteroidSpawnInput = {
  templates: readonly AsteroidTemplate[]
  worldBounds: WorldBounds
  /** Minimum distances of the map config. A new asteroid reads all but `stationOverlapRadius`. */
  distances: SpawnDistances
  hubPoints: readonly Point[]
  stationPoints: readonly Point[]
  existingAsteroidPoints: readonly Point[]
  countToGenerate: number
  /** Source of randomness in `[0, 1)`. Defaults to `Math.random`. */
  random01?: () => number
  /** Seed of each new asteroid. Defaults to `randomUUID`. */
  createSeed?: () => string
}

/**
 * Picks a template with a probability proportional to its `spawn_weight`.
 *
 * @param templates Candidate templates, at least one.
 * @param random01 Source of randomness in `[0, 1)`.
 * @returns The selected template.
 */
export function selectWeightedTemplate(
  templates: readonly AsteroidTemplate[],
  random01: () => number = Math.random,
): AsteroidTemplate {
  const totalWeight = templates.reduce((sum, template) => sum + template.spawn_weight, 0)
  const pick = random01() * totalWeight
  let cumulative = 0
  for (const template of templates) {
    cumulative += template.spawn_weight
    if (pick <= cumulative) {
      return template
    }
  }

  return templates[templates.length - 1]
}

/**
 * Builds new asteroids: a weighted template each, placed in the world bounds away from the hubs,
 * from stations and from every other asteroid, existing or new (`asteroidSpawnRules` of the
 * domain). Pure apart from the default randomness.
 *
 * @param input Templates, map constraints, occupied points and how many asteroids to build.
 * @returns One row per new asteroid, full deposit, not depleted.
 * @throws Error when an asteroid cannot be placed within the attempt limit.
 */
export function buildAsteroidSpawnBatch({
  templates,
  worldBounds,
  distances,
  hubPoints,
  stationPoints,
  existingAsteroidPoints,
  countToGenerate,
  random01 = Math.random,
  createSeed = randomUUID,
}: AsteroidSpawnInput): AsteroidSpawnRow[] {
  const asteroidPoints: Point[] = existingAsteroidPoints.map((point) => ({ ...point }))
  const toInsert: AsteroidSpawnRow[] = []

  for (let i = 0; i < countToGenerate; i += 1) {
    const selectedTemplate = selectWeightedTemplate(templates, random01)
    const placedPoint = findConstrainedPoint({
      worldBounds,
      maxAttempts: MAX_POSITION_ATTEMPTS_PER_ASTEROID,
      rules: asteroidSpawnRules(distances, {
        hubs: hubPoints,
        stations: stationPoints,
        asteroids: asteroidPoints,
      }),
      random01,
    })

    if (!placedPoint) {
      throw new Error(
        `Unable to place asteroid ${i + 1}/${countToGenerate} with constraints after ${MAX_POSITION_ATTEMPTS_PER_ASTEROID} attempts.`,
      )
    }

    asteroidPoints.push(placedPoint)

    toInsert.push({
      templateId: selectedTemplate.id,
      x: placedPoint.x,
      y: placedPoint.y,
      remainingUnits: selectedTemplate.depletion_units,
      seed: createSeed(),
      isDepleted: false,
    })
  }

  return toInsert
}
