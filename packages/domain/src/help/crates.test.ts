import { describe, expect, it } from 'vitest'
import { drawHelpCrates, helpReputation, helpRequestExpiresAt, type HelpRules } from './crates.js'

const RULES: HelpRules = {
  requests_per_day: 2,
  reset_hour_utc: 0,
  request_open_hours: 12,
  options: 3,
  resources_per_crate: 2,
  reputation_permille: 1_500,
  crates: [
    {
      tier: 1,
      min_value_credits: 1_000,
      max_value_credits: 2_000,
      resource_keys: ['water', 'metals', 'carbon'],
    },
    {
      tier: 2,
      min_value_credits: 1_000,
      max_value_credits: 2_000,
      resource_keys: ['water', 'metals'],
    },
  ],
}
const VALUES = new Map([
  ['water', 10],
  ['metals', 25],
  ['carbon', 3_000],
])

function sequence(...values: number[]): () => number {
  return () => {
    const value = values.shift()
    if (value === undefined) {
      throw new Error('no number left')
    }
    return value
  }
}

describe('drawHelpCrates', () => {
  it('draws a pair of goods and a value for each crate, and no pair twice', () => {
    // The pairs are water+metals, water+carbon and metals+carbon. Each crate takes two numbers.
    expect(drawHelpCrates(RULES, 1, VALUES, sequence(0, 0, 0, 0.5, 0, 0.999_999))).toEqual([
      {
        lines: [
          { resourceId: 'water', quantity: 50 },
          { resourceId: 'metals', quantity: 20 },
        ],
        valueCredits: 1_000,
      },
      {
        // A unit worth more than its share is still one unit.
        lines: [
          { resourceId: 'water', quantity: 75 },
          { resourceId: 'carbon', quantity: 1 },
        ],
        valueCredits: 3_750,
      },
      {
        lines: [
          { resourceId: 'metals', quantity: 40 },
          { resourceId: 'carbon', quantity: 1 },
        ],
        valueCredits: 4_000,
      },
    ])
  })

  it('throws for a tier without crates, with too few pairs, or with a resource without value', () => {
    expect(() => drawHelpCrates(RULES, 3, VALUES, () => 0)).toThrow('station tier 3')
    expect(() => drawHelpCrates(RULES, 2, VALUES, () => 0)).toThrow('too few different')
    expect(() => drawHelpCrates(RULES, 1, new Map(), () => 0)).toThrow('no value')
  })
})

describe('helpReputation', () => {
  it('is the share of the value that the rules give', () => {
    expect(helpReputation({ valueCredits: 1_001 }, RULES)).toBe(1_502)
  })
})

describe('helpRequestExpiresAt', () => {
  it('counts from the request', () => {
    expect(helpRequestExpiresAt(5, RULES)).toBe(5 + 12 * 3_600_000)
  })
})
