import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  contractBudget,
  contractDemand,
  contractPriceRange,
  nextReward,
  sizeContract,
  targetFillMs,
  type ContractPriceRange,
  type PredecessorContract,
} from './controller.js'
import { WEEK_MS } from './week.js'

/**
 * A template as the config may give one: a reference value of at least 100 credits (`P6-10a`), a
 * price range around it, a step bound between 1.1 and 2 and a target between half the week and 90
 * percent of it. The seed lies in the range. The settling property needs the upper bound: a target
 * band much narrower than the 15 percent of the first value can fall between two whole rewards,
 * and the reward then swings around it (98.6 percent with rewards near 60 credits does).
 */
const templateArbitrary = fc
  .record({
    reference: fc.integer({ min: 100, max: 100_000 }),
    minPermille: fc.integer({ min: 500, max: 1_000 }),
    maxPermille: fc.integer({ min: 1_000, max: 4_000 }),
    seedFraction: fc.double({ min: 0, max: 1, noNaN: true }),
    targetFillPermille: fc.integer({ min: 500, max: 900 }),
    maxStepPermille: fc.integer({ min: 1_100, max: 2_000 }),
  })
  .map(({ reference, minPermille, maxPermille, seedFraction, ...controller }) => {
    const priceRange = contractPriceRange(reference, minPermille, maxPermille)
    const seedPriceCredits =
      priceRange.minCredits +
      Math.floor(seedFraction * (priceRange.maxCredits - priceRange.minCredits))
    return { priceRange, controller: { ...controller, seedPriceCredits } }
  })

/** A predecessor of any result, with a reward anywhere from 1 credit to twice the range's top. */
function predecessorArbitrary(
  range: ContractPriceRange,
  inRange: boolean,
): fc.Arbitrary<PredecessorContract> {
  const reward = inRange
    ? fc.integer({ min: range.minCredits, max: range.maxCredits })
    : fc.integer({ min: 1, max: 2 * range.maxCredits })
  return fc
    .record({
      rewardPerUnit: reward,
      demandUnits: fc.integer({ min: 1, max: 100_000 }),
      progress: fc.double({ min: 0, max: 1, noNaN: true }),
      filled: fc.boolean(),
      filledAfterMs: fc.integer({ min: 0, max: WEEK_MS - 1 }),
    })
    .map(({ rewardPerUnit, demandUnits, progress, filled, filledAfterMs }) =>
      filled
        ? { rewardPerUnit, demandUnits, committedUnits: demandUnits, filledAfterMs }
        : {
            rewardPerUnit,
            demandUnits,
            committedUnits: Math.min(demandUnits - 1, Math.floor(progress * demandUnits)),
            filledAfterMs: null,
          },
    )
}

const scenarioArbitrary = (inRange: boolean) =>
  templateArbitrary.chain((template) =>
    predecessorArbitrary(template.priceRange, inRange).map((previous) => ({
      ...template,
      previous,
    })),
  )

describe('contractBudget properties', () => {
  it('is whole, never falls when the player days rise, and is flat below the floor', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 10_000_000 }),
        fc.integer({ min: 0, max: 100_000 }),
        fc.integer({ min: 0, max: 100_000 }),
        fc.integer({ min: 1, max: 100 }),
        (base, days, moreDays, minDaily) => {
          const budget = contractBudget(base, days, minDaily)
          expect(Number.isSafeInteger(budget)).toBe(true)
          expect(contractBudget(base, days + moreDays, minDaily)).toBeGreaterThanOrEqual(budget)
          const belowFloor = Math.min(days, 7 * minDaily)
          expect(contractBudget(base, belowFloor, minDaily)).toBe(contractBudget(base, 0, minDaily))
        },
      ),
    )
  })
})

describe('nextReward properties', () => {
  it('is a whole number in the price range for any predecessor', () => {
    fc.assert(
      fc.property(scenarioArbitrary(false), ({ priceRange, controller, previous }) => {
        const reward = nextReward(previous, priceRange, controller)
        expect(Number.isSafeInteger(reward)).toBe(true)
        expect(reward).toBeGreaterThanOrEqual(priceRange.minCredits)
        expect(reward).toBeLessThanOrEqual(priceRange.maxCredits)
      }),
    )
  })

  it('moves by at most one step from a predecessor in the price range', () => {
    fc.assert(
      fc.property(scenarioArbitrary(true), ({ priceRange, controller, previous }) => {
        const reward = nextReward(previous, priceRange, controller)
        const p0 = previous.rewardPerUnit
        expect(reward).toBeGreaterThanOrEqual(Math.ceil((p0 * 1000) / controller.maxStepPermille))
        expect(reward).toBeLessThanOrEqual(Math.floor((p0 * controller.maxStepPermille) / 1000))
      }),
    )
  })

  it('rises after a partial contract, falls after an early one and repeats one on target', () => {
    fc.assert(
      fc.property(scenarioArbitrary(true), ({ priceRange, controller, previous }) => {
        const reward = nextReward(previous, priceRange, controller)
        const p0 = previous.rewardPerUnit
        if (previous.filledAfterMs === null) {
          expect(reward).toBeGreaterThanOrEqual(p0)
          if (p0 < priceRange.maxCredits) {
            expect(reward).toBeGreaterThanOrEqual(p0 + 1)
          }
        } else if (previous.filledAfterMs < targetFillMs(controller)) {
          expect(reward).toBeLessThanOrEqual(p0)
          if (p0 > priceRange.minCredits) {
            expect(reward).toBeLessThanOrEqual(p0 - 1)
          }
        } else {
          expect(reward).toBe(p0)
        }
      }),
    )
  })
})

describe('contractDemand properties', () => {
  const budgetAndRewards = fc
    .record({
      rewardA: fc.integer({ min: 1, max: 100_000 }),
      rewardB: fc.integer({ min: 1, max: 100_000 }),
      extra: fc.integer({ min: 0, max: 1_000_000_000 }),
    })
    .map(({ rewardA, rewardB, extra }) => ({
      rewardA,
      rewardB,
      budget: Math.max(rewardA, rewardB) + extra,
    }))

  it('moves against the reward, never pays above the budget and leaves less than one reward', () => {
    fc.assert(
      fc.property(budgetAndRewards, ({ budget, rewardA, rewardB }) => {
        const demandA = contractDemand(budget, rewardA)
        const demandB = contractDemand(budget, rewardB)
        expect(demandA).toBeGreaterThanOrEqual(1)
        if (rewardA < rewardB) {
          expect(demandA).toBeGreaterThanOrEqual(demandB)
        }
        expect(demandA * rewardA).toBeLessThanOrEqual(budget)
        expect(demandA * rewardA).toBeGreaterThan(budget - rewardA)
      }),
    )
  })

  it('is proportional to the budget at the same reward, up to rounding', () => {
    fc.assert(
      fc.property(
        budgetAndRewards,
        fc.integer({ min: 1, max: 50 }),
        ({ budget, rewardA }, factor) => {
          const scaled = contractDemand(budget * factor, rewardA)
          const single = contractDemand(budget, rewardA)
          expect(scaled - factor * single).toBeGreaterThanOrEqual(0)
          expect(scaled - factor * single).toBeLessThan(factor)
        },
      ),
    )
  })
})

describe('the controller settles', () => {
  /**
   * A world whose players deliver `supply(p) = scale * (p / reference)^elasticity` units in a week
   * without a limit, at an even pace, with `elasticity` below 1: the supply never falls when the
   * reward rises and grows less than in proportion to it. The base budget buys at least 100 units
   * at the top of the price range, so that the rounding to whole units stays small.
   */
  const worldArbitrary = fc.record({
    template: templateArbitrary,
    elasticity: fc.double({ min: 0, max: 0.9, noNaN: true }),
    scaleFactor: fc.double({ min: 0.05, max: 20, noNaN: true }),
    budgetFactor: fc.integer({ min: 100, max: 10_000 }),
    players: fc.integer({ min: 1, max: 1_000 }),
  })

  it('reaches the target band or a limit of the price range within 40 weeks and stays there', () => {
    fc.assert(
      fc.property(
        worldArbitrary,
        ({ template, elasticity, scaleFactor, budgetFactor, players }) => {
          const { priceRange, controller } = template
          const baseBudgetCredits = budgetFactor * priceRange.maxCredits
          const reference = controller.seedPriceCredits
          const firstDemand = (baseBudgetCredits * players) / reference
          const supply = (reward: number) =>
            scaleFactor * firstDemand * Math.pow(reward / reference, elasticity)
          const target = targetFillMs(controller)

          let previous: PredecessorContract | null = null
          let settledAt: number | null = null
          const rewards: number[] = []
          for (let week = 0; week < 60; week += 1) {
            const terms = sizeContract({
              previous,
              priceRange,
              controller,
              baseBudgetCredits,
              countedPlayerDays: 7 * players,
              minDailyActivePlayers: 1,
            })
            const units = supply(terms.rewardPerUnit)
            const delivered = Math.min(terms.demandUnits, Math.floor(units))
            const filledAfterMs =
              delivered === terms.demandUnits
                ? Math.min(WEEK_MS - 1, Math.floor((WEEK_MS * terms.demandUnits) / units))
                : null
            rewards.push(terms.rewardPerUnit)
            const onTarget = filledAfterMs !== null && filledAfterMs >= target
            const atTop = filledAfterMs === null && terms.rewardPerUnit === priceRange.maxCredits
            const atBottom = filledAfterMs !== null && terms.rewardPerUnit === priceRange.minCredits
            if (settledAt === null && (onTarget || atTop || atBottom)) {
              settledAt = week
            }
            previous = {
              rewardPerUnit: terms.rewardPerUnit,
              demandUnits: terms.demandUnits,
              committedUnits: delivered,
              filledAfterMs,
            }
          }
          expect(settledAt).not.toBeNull()
          expect(settledAt!).toBeLessThan(40)
          expect(new Set(rewards.slice(settledAt!)).size).toBe(1)
        },
      ),
    )
  })
})
