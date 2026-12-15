import { describe, expect, it } from 'vitest'
import { expectDomainError } from '../test-support/expect-domain-error.js'
import {
  activePlayerDays,
  contractBudget,
  contractDemand,
  contractPriceRange,
  nextReward,
  sizeContract,
  targetFillMs,
  type ContractControllerParameters,
  type ContractTerms,
  type PredecessorContract,
} from './controller.js'
import { WEEK_MS } from './week.js'

/** The Mars `station_parts` template of ADR-0011, section 17, with the first values of section 3. */
const PRICE_RANGE = contractPriceRange(3_000, 500, 2_000)
const CONTROLLER: ContractControllerParameters = {
  seedPriceCredits: 3_000,
  targetFillPermille: 850,
  maxStepPermille: 1_250,
}
const BASE_BUDGET = 60_000

function size(previous: PredecessorContract | null, countedPlayerDays: number): ContractTerms {
  return sizeContract({
    previous,
    priceRange: PRICE_RANGE,
    controller: CONTROLLER,
    baseBudgetCredits: BASE_BUDGET,
    countedPlayerDays,
    minDailyActivePlayers: 1,
  })
}

describe('contractPriceRange', () => {
  it('is 0.5 to 2 times the reference value, rounded inwards', () => {
    expect(PRICE_RANGE).toEqual({ minCredits: 1_500, maxCredits: 6_000 })
    expect(contractPriceRange(2_400, 500, 2_000)).toEqual({ minCredits: 1_200, maxCredits: 4_800 })
    expect(contractPriceRange(101, 500, 2_000)).toEqual({ minCredits: 51, maxCredits: 202 })
    expect(contractPriceRange(3, 333, 999)).toEqual({ minCredits: 1, maxCredits: 2 })
  })

  it('refuses bounds out of order and a range with no whole number', () => {
    expectDomainError(() => contractPriceRange(3_000, 2_000, 500), 'invalid_contract_input')
    expectDomainError(() => contractPriceRange(1, 500, 900), 'invalid_contract_input')
    expectDomainError(() => contractPriceRange(0, 500, 2_000), 'invalid_contract_input')
  })
})

describe('contractBudget', () => {
  it('is the base value times the average number of daily active players (section 18)', () => {
    expect(contractBudget(BASE_BUDGET, 15, 1)).toBe(128_571)
    expect(contractDemand(128_571, 3_000)).toBe(42)
    expect(contractBudget(BASE_BUDGET, 280, 1)).toBe(2_400_000)
  })

  it('counts at least seven times the floor of daily active players', () => {
    expect(activePlayerDays(0, 1)).toBe(7)
    expect(activePlayerDays(3, 2)).toBe(14)
    expect(activePlayerDays(15, 2)).toBe(15)
    expect(contractBudget(BASE_BUDGET, 0, 1)).toBe(BASE_BUDGET)
    expect(contractBudget(BASE_BUDGET, 6, 1)).toBe(BASE_BUDGET)
  })
})

describe('contractDemand', () => {
  it('is what the budget buys at the reward, and refuses a budget below one reward', () => {
    expect(contractDemand(2_400_000, 3_750)).toBe(640)
    expect(contractDemand(2_400_000, 5_621)).toBe(426)
    expect(contractDemand(5_000, 5_000)).toBe(1)
    expectDomainError(() => contractDemand(4_999, 5_000), 'invalid_contract_input')
  })
})

describe('nextReward', () => {
  it('starts from the seed and refuses a seed outside the price range', () => {
    expect(nextReward(null, PRICE_RANGE, CONTROLLER)).toBe(3_000)
    expectDomainError(
      () => nextReward(null, PRICE_RANGE, { ...CONTROLLER, seedPriceCredits: 6_001 }),
      'invalid_contract_input',
    )
  })

  it('targets 85 percent of the week, 514,080,000 ms', () => {
    expect(targetFillMs(CONTROLLER)).toBe(514_080_000)
  })

  it('repeats a contract filled at or after the target time', () => {
    const filledAt = (filledAfterMs: number): PredecessorContract => ({
      rewardPerUnit: 3_000,
      demandUnits: 800,
      committedUnits: 800,
      filledAfterMs,
    })
    expect(nextReward(filledAt(514_080_000), PRICE_RANGE, CONTROLLER)).toBe(3_000)
    expect(nextReward(filledAt(WEEK_MS - 1), PRICE_RANGE, CONTROLLER)).toBe(3_000)
    expect(nextReward(filledAt(514_079_999), PRICE_RANGE, CONTROLLER)).toBe(2_999)
  })

  it('raises the reward by the step bound after a week with no delivery, up to p_max', () => {
    const nothing = (rewardPerUnit: number): PredecessorContract => ({
      rewardPerUnit,
      demandUnits: 800,
      committedUnits: 0,
      filledAfterMs: null,
    })
    expect(nextReward(nothing(3_000), PRICE_RANGE, CONTROLLER)).toBe(3_750)
    expect(nextReward(nothing(5_000), PRICE_RANGE, CONTROLLER)).toBe(6_000)
  })

  it('refuses a predecessor whose progress and fill time disagree', () => {
    const base = { rewardPerUnit: 3_000, demandUnits: 800 }
    for (const previous of [
      { ...base, committedUnits: 800, filledAfterMs: null },
      { ...base, committedUnits: 799, filledAfterMs: 1_000 },
      { ...base, committedUnits: 801, filledAfterMs: null },
      { ...base, committedUnits: 800, filledAfterMs: WEEK_MS },
      { ...base, demandUnits: 0, committedUnits: 0, filledAfterMs: null },
    ]) {
      expectDomainError(
        () => nextReward(previous, PRICE_RANGE, CONTROLLER),
        'invalid_contract_input',
      )
    }
  })

  it('refuses controller values out of range', () => {
    expectDomainError(
      () => nextReward(null, PRICE_RANGE, { ...CONTROLLER, maxStepPermille: 1_000 }),
      'invalid_contract_input',
    )
    expectDomainError(
      () => nextReward(null, PRICE_RANGE, { ...CONTROLLER, targetFillPermille: 1_001 }),
      'invalid_contract_input',
    )
  })
})

describe('four weeks of one template (ADR-0011, section 17)', () => {
  it('reproduces the table week by week', () => {
    const week1 = size(null, 280)
    expect(week1).toEqual({
      activePlayerDays: 280,
      budgetCredits: 2_400_000,
      rewardPerUnit: 3_000,
      demandUnits: 800,
    })

    const week2 = size({ ...contractOf(week1), committedUnits: 500, filledAfterMs: null }, 280)
    expect(week2).toMatchObject({
      budgetCredits: 2_400_000,
      rewardPerUnit: 3_750,
      demandUnits: 640,
    })

    const week3 = size(
      { ...contractOf(week2), committedUnits: 640, filledAfterMs: 302_400_000 },
      280,
    )
    expect(week3).toMatchObject({
      budgetCredits: 2_400_000,
      rewardPerUnit: 3_000,
      demandUnits: 800,
    })

    const week4 = size(
      { ...contractOf(week3), committedUnits: 800, filledAfterMs: 561_600_000 },
      350,
    )
    expect(week4).toEqual({
      activePlayerDays: 350,
      budgetCredits: 3_000_000,
      rewardPerUnit: 3_000,
      demandUnits: 1_000,
    })
  })
})

/**
 * The two worlds of the roadmap, section 12, "Delivery contracts design", point 4. The players
 * would deliver `k * sqrt(p / 3000)` units in a week without a limit, rounded to the nearest unit,
 * at an even pace: a contract they can fill is full after `demand / supply` of the week.
 */
describe('the two simulated worlds of the roadmap, point 4', () => {
  interface WeekRow {
    readonly players: number
    readonly budget: number
    readonly reward: number
    readonly demand: number
    readonly delivered: number
    readonly filledPercent: number | null
    readonly issued: number
  }

  function simulate(k: number, playersByWeek: readonly number[]): WeekRow[] {
    const rows: WeekRow[] = []
    let previous: PredecessorContract | null = null
    for (const players of playersByWeek) {
      const terms = size(previous, 7 * players)
      const supply = Math.round(((k * players) / 40) * Math.sqrt(terms.rewardPerUnit / 3_000))
      const delivered = Math.min(supply, terms.demandUnits)
      const filledAfterMs =
        delivered === terms.demandUnits ? Math.floor((WEEK_MS * terms.demandUnits) / supply) : null
      rows.push({
        players,
        budget: terms.budgetCredits,
        reward: terms.rewardPerUnit,
        demand: terms.demandUnits,
        delivered,
        filledPercent: filledAfterMs === null ? null : Math.round((100 * filledAfterMs) / WEEK_MS),
        issued: delivered * terms.rewardPerUnit,
      })
      previous = { ...contractOf(terms), committedUnits: delivered, filledAfterMs }
    }
    return rows
  }

  it('a world that delivers little climbs by the step bound and settles at 5,621', () => {
    expect(simulate(342, [40, 40, 40, 40, 40, 60])).toEqual([
      row(40, 2_400_000, 3_000, 800, 342, null, 1_026_000),
      row(40, 2_400_000, 3_750, 640, 382, null, 1_432_500),
      row(40, 2_400_000, 4_687, 512, 427, null, 2_001_349),
      row(40, 2_400_000, 5_621, 426, 426, 91, 2_394_546),
      row(40, 2_400_000, 5_621, 426, 426, 91, 2_394_546),
      row(60, 3_600_000, 5_621, 640, 640, 91, 3_597_440),
    ])
  })

  it('a world that delivers four times as much falls by the step bound and settles at 2,132', () => {
    expect(simulate(1_480, [40, 40, 40, 40])).toEqual([
      row(40, 2_400_000, 3_000, 800, 800, 54, 2_400_000),
      row(40, 2_400_000, 2_400, 1_000, 1_000, 76, 2_400_000),
      row(40, 2_400_000, 2_132, 1_125, 1_125, 90, 2_398_500),
      row(40, 2_400_000, 2_132, 1_125, 1_125, 90, 2_398_500),
    ])
  })

  function row(
    players: number,
    budget: number,
    reward: number,
    demand: number,
    delivered: number,
    filledPercent: number | null,
    issued: number,
  ): WeekRow {
    return { players, budget, reward, demand, delivered, filledPercent, issued }
  }
})

function contractOf(
  terms: ContractTerms,
): Pick<PredecessorContract, 'rewardPerUnit' | 'demandUnits'> {
  return { rewardPerUnit: terms.rewardPerUnit, demandUnits: terms.demandUnits }
}
