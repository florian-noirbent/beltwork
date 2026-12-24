import { describe, expect, it } from 'vitest'
import { testBotProfile, testBotsConfig } from '../test/botFixtures.js'
import { planPopulation, targetBotCount, type PopulationState } from './bot-population.js'

const DAY_MS = 24 * 60 * 60_000
const NOW = new Date('2026-12-14T12:00:00.000Z')
const YESTERDAY = new Date(NOW.getTime() - DAY_MS)

/** Every draw acts. */
const always = () => 0
const never = () => 0.99

const config = {
  population: testBotsConfig({
    min_daily_active_players: 50,
    surplus_tolerance: 2,
    daily_replacement_permille: 30,
  }).population,
  profiles: [testBotProfile({ skip_day_permille: 0 })],
}

function state(change: Partial<PopulationState>): PopulationState {
  return {
    now: NOW,
    realActivePlayers: 0,
    activeBots: 50,
    lastReplacementAt: NOW,
    ...change,
  }
}

const plan = (change: Partial<PopulationState>, random = always) =>
  planPopulation(config, state(change), random)

describe('targetBotCount', () => {
  it('is the gap to the floor, and none at or above it', () => {
    expect(targetBotCount(config, 0)).toBe(50)
    expect(targetBotCount(config, 38)).toBe(12)
    expect(targetBotCount(config, 50)).toBe(0)
    expect(targetBotCount(config, 80)).toBe(0)
  })

  it('makes up for the days that the profiles skip, by their weight', () => {
    const profiles = [
      testBotProfile({ weight: 3, skip_day_permille: 0 }),
      testBotProfile({ weight: 1, skip_day_permille: 400 }),
    ]
    // The bots play on nine days out of ten.
    expect(targetBotCount({ ...config, profiles }, 5)).toBe(50)
    expect(targetBotCount({ ...config, profiles }, 0)).toBe(56)
    expect(
      targetBotCount({ ...config, profiles: [testBotProfile({ skip_day_permille: 1000 })] }, 0),
    ).toBe(50)
  })
})

describe('planPopulation', () => {
  it('creates every missing bot', () => {
    expect(plan({ activeBots: 0 })).toEqual({
      target: 50,
      create: 50,
      retireSurplus: 0,
      replace: 0,
    })
    expect(plan({ activeBots: 49 }).create).toBe(1)
    expect(plan({ activeBots: 50 }).create).toBe(0)
  })

  it('retires the surplus bots when real players join, down to the tolerance', () => {
    expect(plan({ realActivePlayers: 2 }).retireSurplus).toBe(0)
    expect(plan({ realActivePlayers: 3 }).retireSurplus).toBe(1)
    expect(plan({ realActivePlayers: 20 }).retireSurplus).toBe(18)
  })

  it('retires every bot when the real players reach the floor', () => {
    expect(plan({ realActivePlayers: 50, activeBots: 1 })).toEqual({
      target: 0,
      create: 0,
      retireSurplus: 1,
      replace: 0,
    })
    expect(plan({ realActivePlayers: 50, activeBots: 0 }).retireSurplus).toBe(0)
  })

  it('replaces the configured share of the bots, the fraction of a bot by chance', () => {
    // 3 % of 50 bots: one and a half.
    expect(plan({ lastReplacementAt: YESTERDAY }, always).replace).toBe(2)
    expect(plan({ lastReplacementAt: YESTERDAY }, never).replace).toBe(1)
    expect(plan({ lastReplacementAt: YESTERDAY, activeBots: 52 }, never).replace).toBe(1)
  })

  it('replaces a share of the bots that stay, also while it creates or retires', () => {
    expect(plan({ lastReplacementAt: YESTERDAY, activeBots: 10 }, never)).toEqual({
      target: 50,
      create: 40,
      retireSurplus: 0,
      replace: 0,
    })
    expect(plan({ lastReplacementAt: YESTERDAY, activeBots: 40 }, never).replace).toBe(1)
    // 20 bots stay, with the tolerance 22: 0.66 bot.
    expect(plan({ lastReplacementAt: YESTERDAY, realActivePlayers: 30 }, always)).toEqual({
      target: 20,
      create: 0,
      retireSurplus: 28,
      replace: 1,
    })
  })

  it('replaces none within 20 hours of the last time, so a restart repeats none', () => {
    const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 60 * 60_000)
    expect(plan({ lastReplacementAt: hoursAgo(19) }).replace).toBe(0)
    expect(plan({ lastReplacementAt: hoursAgo(20) }).replace).toBe(2)
    expect(plan({ lastReplacementAt: null }).replace).toBe(0)
  })
})
