import { describe, expect, it } from 'vitest'
import { seededRandom01 } from '../random/seeded.js'
import { dailyGiftPeriod, drawDailyGift, type DailyGiftRules } from './daily-gift.js'

const RULES: DailyGiftRules = {
  reset_hour_utc: 0,
  credits_chance_permille: 500,
  min_value_credits: 1000,
  max_value_credits: 2000,
  resource_keys: ['water', 'conductors'],
}
const VALUES = new Map([
  ['water', 100],
  ['conductors', 400],
])

function drawMany(rules: DailyGiftRules, count = 4000) {
  const random = seededRandom01('gifts')
  return Array.from({ length: count }, () => drawDailyGift(rules, VALUES, random))
}

describe('dailyGiftPeriod', () => {
  const at = (text: string) => Date.parse(text)

  it('starts at the reset itself and ends at the next one', () => {
    const period = { startsAt: at('2026-12-29T00:00:00Z'), endsAt: at('2026-12-30T00:00:00Z') }
    expect(dailyGiftPeriod(at('2026-12-29T00:00:00Z'), 0)).toEqual(period)
    expect(dailyGiftPeriod(at('2026-12-29T23:59:59.999Z'), 0)).toEqual(period)
  })

  it('belongs to the day before until the reset hour', () => {
    const period = { startsAt: at('2026-12-28T18:00:00Z'), endsAt: at('2026-12-29T18:00:00Z') }
    expect(dailyGiftPeriod(at('2026-12-29T17:59:59.999Z'), 18)).toEqual(period)
    expect(dailyGiftPeriod(at('2026-12-29T18:00:00Z'), 18).startsAt).toBe(period.endsAt)
  })
})

describe('drawDailyGift', () => {
  it('draws whole amounts worth the range, both ends included', () => {
    const amounts = new Map<string, Set<number>>()
    for (const gift of drawMany(RULES)) {
      const id = gift.kind === 'credits' ? 'credits' : gift.resourceId
      amounts.set(id, (amounts.get(id) ?? new Set()).add(gift.amount))
    }
    const sorted = (id: string) => [...(amounts.get(id) ?? [])].sort((a, b) => a - b)
    expect(sorted('conductors')).toEqual([3, 4, 5])
    expect(sorted('water')).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20])
    expect(sorted('credits')[0]).toBeGreaterThanOrEqual(1000)
    expect(sorted('credits').at(-1)).toBeLessThanOrEqual(2000)
  })

  it('gives credits at their chance, and each resource as often as the others', () => {
    const gifts = drawMany(RULES)
    const share = (id: string) =>
      gifts.filter((gift) => (gift.kind === 'credits' ? 'credits' : gift.resourceId) === id)
        .length / gifts.length
    expect(share('credits')).toBeCloseTo(0.5, 1)
    expect(share('water')).toBeCloseTo(0.25, 1)
    expect(share('conductors')).toBeCloseTo(0.25, 1)
    const kinds = (permille: number) =>
      new Set(drawMany({ ...RULES, credits_chance_permille: permille }).map(({ kind }) => kind))
    expect(kinds(0)).toEqual(new Set(['resource']))
    expect(kinds(1000)).toEqual(new Set(['credits']))
  })

  it('refuses a resource without a value', () => {
    const rules = { ...RULES, credits_chance_permille: 0, resource_keys: ['gold'] }
    expect(() => drawDailyGift(rules, VALUES, () => 0)).toThrow('gold')
  })
})
