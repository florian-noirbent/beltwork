import {
  contractBudget,
  contractDemand,
  contractPriceRange,
  CYCLER_DIRECTIONS,
  DomainError,
  cyclerPathFromRandom,
  cyclerVelocity,
  meetCycler,
  portableDistanceUnits,
  WEEK_MS,
  weekOf,
  type CyclerPath,
} from '@beltwork/domain'
import {
  CONTRACT_WEEK_MS,
  cyclerPathExtremes,
  minUnitsInTargetBand,
  templatePriceRange,
  type GameCatalog,
} from '@beltwork/game-config'
import { beforeAll, describe, expect, it } from 'vitest'
import { loadApiGameConfig } from './game-config.js'
import { mapRules } from './map/config.js'

/**
 * The contract rules of `@beltwork/domain` applied to `gameconfig/contracts.json`. The config
 * package may not import the domain, so it bounds the config with its own copies of the price
 * range and of the cycler's path extremes (`templatePriceRange`, `cyclerPathExtremes`). These
 * tests are the one place that may import both: they check that the copies agree with the domain
 * and that the domain accepts what the config's reference rules accept.
 */

const MS_PER_MINUTE = 60_000

/** A random source that returns the given draws in order. */
function draws(...values: number[]): () => number {
  let index = 0
  return () => {
    const value = values[index]
    index += 1
    if (value === undefined) {
      throw new Error('the path took more draws than given')
    }
    return value
  }
}

/** The draw that picks direction `index` of {@link CYCLER_DIRECTIONS}. */
function directionDraw(index: number): number {
  return (index + 0.5) / CYCLER_DIRECTIONS.length
}

function pathLength(path: CyclerPath): number {
  return portableDistanceUnits(path.entry, path.exit)
}

describe('contract config against the domain', () => {
  let catalog: GameCatalog

  beforeAll(async () => {
    catalog = (await loadApiGameConfig()).catalog
  })

  it('uses the week of the domain', () => {
    expect(CONTRACT_WEEK_MS).toBe(WEEK_MS)
  })

  it('computes the price range of every template as the domain does', () => {
    const contracts = catalog.config.contracts
    for (const issuer of contracts.issuers) {
      for (const template of issuer.templates) {
        const reference = catalog.resourcesById.get(template.resource_id)?.base_value_credits
        if (reference === undefined) {
          throw new Error(`${template.resource_id} is not a resource`)
        }
        expect(templatePriceRange(reference, contracts), template.resource_id).toEqual(
          contractPriceRange(reference, contracts.min_price_permille, contracts.max_price_permille),
        )
      }
    }
  })

  it('computes the price range as the domain does at the edges of the rounding', () => {
    const references = [100, 101, 333, 2_400, 3_000, 99_999]
    const bounds = [
      [500, 2_000],
      [1, 1],
      [999, 1_000],
      [1_001, 1_501],
    ] as const
    let empty = 0
    for (const reference of references) {
      for (const [min, max] of bounds) {
        const label = `${String(reference)} ${String(min)} ${String(max)}`
        const range = templatePriceRange(reference, {
          min_price_permille: min,
          max_price_permille: max,
        })
        if (range.minCredits > range.maxCredits) {
          // A range without a whole price: the domain refuses it, and so does the reference rule
          // contract-seed-prices-in-range, since no seed lies in it.
          empty += 1
          expect(() => contractPriceRange(reference, min, max), label).toThrow(DomainError)
          continue
        }
        expect(range, label).toEqual(contractPriceRange(reference, min, max))
      }
    }
    // 1 to 1 permille holds a whole price only for a reference value that is a multiple of 1,000.
    expect(empty).toBe(5)
  })

  it('makes the smallest contract of every template ask for enough units at the highest price', () => {
    const contracts = catalog.config.contracts
    const units = minUnitsInTargetBand(contracts.target_fill_permille)
    for (const issuer of contracts.issuers) {
      for (const template of issuer.templates) {
        const reference = catalog.resourcesById.get(template.resource_id)?.base_value_credits ?? 0
        const { maxCredits } = contractPriceRange(
          reference,
          contracts.min_price_permille,
          contracts.max_price_permille,
        )
        // No player counted: the budget falls to the floor of min_daily_active_players.
        const budget = contractBudget(
          template.base_budget_credits,
          0,
          contracts.min_daily_active_players,
        )
        expect(contractDemand(budget, maxCredits), template.resource_id).toBeGreaterThanOrEqual(
          units,
        )
      }
    }
  })

  it('bounds every path the domain draws by the extremes of the config package', () => {
    const { worldBounds } = mapRules(catalog)
    const margin = catalog.config.contracts.cycler.edge_margin_permille
    const extremes = cyclerPathExtremes(catalog.config.map.world_bounds, margin)
    const fractions = [0, 0.25, 0.5, 0.75, 1 - Number.EPSILON]
    const week = weekOf(Date.UTC(2027, 0, 6))
    let shortest = Infinity
    let longest = 0
    CYCLER_DIRECTIONS.forEach((direction, index) => {
      for (const entry of fractions) {
        for (const exit of fractions) {
          const path = cyclerPathFromRandom(
            draws(directionDraw(index), entry, exit),
            worldBounds,
            margin,
          )
          expect(path.direction).toBe(direction)
          const length = pathLength(path)
          shortest = Math.min(shortest, length)
          longest = Math.max(longest, length)
          const velocity = cyclerVelocity(path, week)
          const speedPerMin = Math.sqrt(velocity.x ** 2 + velocity.y ** 2) * MS_PER_MINUTE
          expect(speedPerMin).toBeLessThanOrEqual(extremes.highestSpeedUnitsPerMin * (1 + 1e-12))
          expect(speedPerMin).toBeGreaterThanOrEqual(extremes.lowestSpeedUnitsPerMin * (1 - 1e-12))
        }
      }
    })
    expect(shortest).toBeCloseTo(extremes.shortestUnits, 6)
    expect(longest).toBeCloseTo(extremes.longestUnits, 6)
  })

  it('lets the Trade Dock freighter meet the fastest cycler from a far corner', () => {
    const { worldBounds } = mapRules(catalog)
    const margin = catalog.config.contracts.cycler.edge_margin_permille
    const dock = [...catalog.buildingsById.values()].find(
      (building) => building.operational_rules?.freighter !== undefined,
    )
    const speed = dock?.operational_rules?.freighter?.move_speed_units_per_min
    if (speed === undefined) {
      throw new Error('no Trade Dock freighter in the config')
    }
    // West to east from the lowest allowed entry to the highest allowed exit: the longest path.
    const path = cyclerPathFromRandom(
      draws(directionDraw(0), 0, 1 - Number.EPSILON),
      worldBounds,
      margin,
    )
    const week = weekOf(Date.UTC(2027, 0, 6))
    const corner = { x: worldBounds.minX, y: worldBounds.maxY }
    const result = meetCycler(path, week, corner, speed, week.opensAt)
    expect(result.ok).toBe(true)
  })
})
