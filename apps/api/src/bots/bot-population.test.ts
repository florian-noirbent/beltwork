import { describe, expect, it } from 'vitest'
import { seededRandom, testBotProfile, testBotsConfig } from '../test/botFixtures.js'
import { planPopulation, targetBotCount, type PopulationState } from './bot-population.js'

const MINUTE_MS = 60_000
const DAY_MS = 24 * 60 * MINUTE_MS
const NOW = new Date('2026-12-14T12:00:00.000Z')

/** Every draw acts. */
const always = () => 0

const config = {
  population: testBotsConfig({
    min_daily_active_players: 50,
    max_new_bots_per_hour: 6,
    max_retired_per_hour: 3,
    surplus_tolerance: 2,
    daily_replacement_permille: 100,
  }).population,
  profiles: [testBotProfile({ skip_day_permille: 0 })],
}

function state(change: Partial<PopulationState>): PopulationState {
  return {
    now: NOW,
    realActivePlayers: 0,
    activeBots: 50,
    createdLastHour: 0,
    retiredLastHour: 0,
    lastReplacementAt: NOW,
    ...change,
  }
}

const plan = (change: Partial<PopulationState>, random = always, interval = MINUTE_MS) =>
  planPopulation(config, state(change), interval, random)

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
  it('creates missing bots, a few at a time and no more than the hour allows', () => {
    expect(plan({ activeBots: 0 })).toEqual({ target: 50, create: 1, retireSurplus: 0, replace: 0 })
    expect(plan({ activeBots: 0 }, always, 60 * MINUTE_MS).create).toBe(6)
    expect(plan({ activeBots: 0, createdLastHour: 4 }, always, 60 * MINUTE_MS).create).toBe(2)
    expect(plan({ activeBots: 0, createdLastHour: 6 }).create).toBe(0)
    expect(plan({ activeBots: 49 }, always, 60 * MINUTE_MS).create).toBe(1)
    expect(plan({ activeBots: 0 }, () => 0.99).create).toBe(0)
  })

  it('retires surplus bots when real players join, down to the tolerance', () => {
    expect(plan({ realActivePlayers: 2 }).retireSurplus).toBe(0)
    expect(plan({ realActivePlayers: 3 }).retireSurplus).toBe(1)
    expect(plan({ realActivePlayers: 20 }, always, 60 * MINUTE_MS).retireSurplus).toBe(3)
    expect(plan({ realActivePlayers: 20, retiredLastHour: 3 }).retireSurplus).toBe(0)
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

  it('replaces the configured share of the bots per day, at irregular intervals', () => {
    const random = seededRandom(11)
    const at: number[] = []
    let last = NOW
    const days = 100
    for (let minute = 1; minute <= days * 24 * 60; minute += 1) {
      const now = new Date(NOW.getTime() + minute * MINUTE_MS)
      if (plan({ now, lastReplacementAt: last }, random).replace === 1) {
        at.push(now.getTime())
        last = now
      }
    }
    // A tenth of 50 bots: 5 a day.
    expect(at.length / days).toBeGreaterThan(4.5)
    expect(at.length / days).toBeLessThan(5.5)
    const gaps = at.slice(1).map((time, index) => time - at[index])
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(DAY_MS / 10)
    expect(Math.max(...gaps)).toBeGreaterThan(DAY_MS / 5)
  })

  it('replaces one bot at most after a long stop, and none while bots are missing', () => {
    const longAgo = new Date(NOW.getTime() - 30 * DAY_MS)
    expect(plan({ lastReplacementAt: longAgo }).replace).toBe(1)
    expect(plan({ lastReplacementAt: longAgo, activeBots: 49 }).replace).toBe(0)
    expect(plan({ lastReplacementAt: longAgo, realActivePlayers: 30 }).replace).toBe(0)
    expect(plan({ lastReplacementAt: null }).replace).toBe(0)
  })
})
