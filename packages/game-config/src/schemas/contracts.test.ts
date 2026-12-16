import { describe, expect, it } from 'vitest'
import { formatIssuePath } from '../issues.js'
import { deleteAt, getAt, readRealRawConfig, setAt } from '../test-support/fixtures.js'
import {
  CONTRACT_WEEK_MS,
  contractsConfigSchema,
  cyclerPathExtremes,
  MAX_TARGET_FILL_PERMILLE,
  MIN_TARGET_FILL_PERMILLE,
  minUnitsInTargetBand,
  templatePriceRange,
  weeklyBudgetPerDailyActivePlayer,
} from './contracts.js'

/** A fresh copy of the real `contracts.json`, as parsed JSON. */
function realContracts(): object {
  return readRealRawConfig().contracts as object
}

/** The real file with the value at `path` replaced, validated: each issue as `path: message`. */
function issuesWith(path: readonly PropertyKey[], value: unknown): string[] {
  const file = realContracts()
  setAt(file, path, value)
  return issuesOf(file)
}

function issuesOf(file: unknown): string[] {
  const result = contractsConfigSchema.safeParse(file)
  return result.success
    ? []
    : result.error.issues.map((issue) => `${formatIssuePath(issue.path)}: ${issue.message}`)
}

const TEMPLATE = ['issuers', 0, 'templates', 0] as const

describe('contractsConfigSchema on the real file', () => {
  it('holds the owner decisions and the values of the balancing pass (P7-12)', () => {
    const config = contractsConfigSchema.parse(realContracts())
    expect(config).toMatchObject({
      min_price_permille: 500,
      max_price_permille: 2000,
      target_fill_permille: 850,
      max_step_permille: 1250,
      min_daily_active_players: 1,
      min_trade_dock_level: 5,
      cycler: { edge_margin_permille: 100 },
    })
    expect(config.sink_faucet_target).toEqual({ min_permille: 400, max_permille: 1000 })
    expect(
      config.issuers.map((issuer) => [
        issuer.hub_id,
        issuer.templates.map((template) => template.resource_id),
      ]),
    ).toEqual([
      ['ares_depot', ['station_parts']],
      ['tranquility_relay', ['rig_kits']],
    ])
  })

  it('seeds every template at the reference value of its resource', () => {
    const { contracts, resources } = readRealRawConfig() as {
      contracts: { issuers: { templates: { resource_id: string; seed_price_credits: number }[] }[] }
      resources: { resources: { id: string; base_value_credits: number }[] }
    }
    for (const template of contracts.issuers.flatMap((issuer) => issuer.templates)) {
      const resource = resources.resources.find((entry) => entry.id === template.resource_id)
      expect(template.seed_price_credits, template.resource_id).toBe(resource?.base_value_credits)
    }
  })
})

describe('contractsConfigSchema', () => {
  it.each([
    'min_price_permille',
    'max_price_permille',
    'max_step_permille',
    'min_daily_active_players',
    'min_trade_dock_level',
  ])('requires %s to be a whole number above zero', (key) => {
    expect(issuesWith([key], 0)).not.toEqual([])
    expect(issuesWith([key], -1)).not.toEqual([])
    expect(issuesWith([key], 1250.5)).not.toEqual([])
  })

  it.each(['base_budget_credits', 'seed_price_credits'])(
    'requires a template %s to be a whole number above zero',
    (key) => {
      expect(issuesWith([...TEMPLATE, key], 0)).toEqual([
        `issuers[0].templates[0].${key}: Too small: expected number to be >0`,
      ])
      expect(issuesWith([...TEMPLATE, key], 2.5)).toEqual([
        `issuers[0].templates[0].${key}: Invalid input: expected int, received number`,
      ])
    },
  )

  it('accepts a minimum price equal to the maximum and rejects one above it', () => {
    expect(issuesWith(['min_price_permille'], 2000)).toEqual([])
    expect(issuesWith(['min_price_permille'], 2001)).toEqual([
      'max_price_permille: must be at least min_price_permille',
    ])
  })

  it('keeps target_fill_permille between 500 and 900, whole', () => {
    expect(MIN_TARGET_FILL_PERMILLE).toBe(500)
    expect(MAX_TARGET_FILL_PERMILLE).toBe(900)
    expect(issuesWith(['target_fill_permille'], 500)).toEqual([])
    expect(issuesWith(['target_fill_permille'], 900)).toEqual([])
    expect(issuesWith(['target_fill_permille'], 499)).toEqual([
      'target_fill_permille: must be at least 500',
    ])
    expect(issuesWith(['target_fill_permille'], 901)).toEqual([
      'target_fill_permille: must be at most 900',
    ])
    expect(issuesWith(['target_fill_permille'], 850.5)).not.toEqual([])
  })

  it('requires max_step_permille above 1000', () => {
    expect(issuesWith(['max_step_permille'], 1001)).toEqual([])
    expect(issuesWith(['max_step_permille'], 1000)).toEqual([
      'max_step_permille: must be greater than 1000',
    ])
  })

  it('keeps the edge margin a whole number in [0, 500)', () => {
    expect(issuesWith(['cycler', 'edge_margin_permille'], 0)).toEqual([])
    expect(issuesWith(['cycler', 'edge_margin_permille'], 499)).toEqual([])
    expect(issuesWith(['cycler', 'edge_margin_permille'], 500)).toEqual([
      'cycler.edge_margin_permille: must be below 500',
    ])
    expect(issuesWith(['cycler', 'edge_margin_permille'], -1)).not.toEqual([])
    expect(issuesWith(['cycler', 'edge_margin_permille'], 100.5)).not.toEqual([])
  })

  it('rejects an empty or padded cycler seed', () => {
    expect(issuesWith(['cycler', 'seed'], '')).toEqual(['cycler.seed: must not be empty'])
    expect(issuesWith(['cycler', 'seed'], ' seed')).toEqual([
      'cycler.seed: must not start or end with whitespace',
    ])
  })

  it('rejects a hub that issues twice and a resource listed twice by one hub', () => {
    const file = realContracts()
    setAt(file, ['issuers', 1, 'hub_id'], getAt(file, ['issuers', 0, 'hub_id']))
    setAt(file, ['issuers', 0, 'templates', 1], getAt(file, TEMPLATE))
    expect(issuesOf(file)).toEqual([
      'issuers[0].templates[1].resource_id: duplicate template resource "station_parts" (first defined at index 0)',
      'issuers[1].hub_id: duplicate issuing hub "ares_depot" (first defined at index 0)',
    ])
  })

  it('accepts the same resource at two hubs', () => {
    expect(issuesWith(['issuers', 1, 'templates', 0, 'resource_id'], 'station_parts')).toEqual([])
  })

  it('rejects an empty issuer list and an issuer without templates', () => {
    expect(issuesWith(['issuers'], [])).toEqual(['issuers: must list at least one issuing hub'])
    expect(issuesWith(['issuers', 0, 'templates'], [])).toEqual([
      'issuers[0].templates: must list at least one template',
    ])
  })

  it('rejects an unknown key in a template, an issuer and the cycler', () => {
    expect(issuesWith([...TEMPLATE, 'speed'], 1)).toEqual([
      'issuers[0].templates[0]: Unrecognized key: "speed"',
    ])
    expect(issuesWith(['issuers', 0, 'name'], 'Mars')).toEqual([
      'issuers[0]: Unrecognized key: "name"',
    ])
    expect(issuesWith(['cycler', 'speed_units_per_min'], 1)).toEqual([
      'cycler: Unrecognized key: "speed_units_per_min"',
    ])
  })

  it('requires the cycler block and every file-level value', () => {
    const file = realContracts()
    deleteAt(file, ['cycler'])
    deleteAt(file, ['min_trade_dock_level'])
    expect(issuesOf(file)).toEqual([
      'min_trade_dock_level: Invalid input: expected number, received undefined',
      'cycler: Invalid input: expected object, received undefined',
    ])
  })

  describe('sink_faucet_target', () => {
    it('may be absent, and accepts a range of whole numbers above zero', () => {
      expect(issuesWith(['sink_faucet_target'], { min_permille: 300, max_permille: 600 })).toEqual(
        [],
      )
      expect(issuesWith(['sink_faucet_target'], { min_permille: 500, max_permille: 500 })).toEqual(
        [],
      )
    })

    it('rejects a minimum above the maximum', () => {
      expect(issuesWith(['sink_faucet_target'], { min_permille: 601, max_permille: 600 })).toEqual([
        'sink_faucet_target.max_permille: must be at least min_permille',
      ])
    })

    it('rejects values that are not whole or not above zero, and unknown keys', () => {
      expect(
        issuesWith(['sink_faucet_target'], { min_permille: 0.5, max_permille: 600 }),
      ).not.toEqual([])
      expect(
        issuesWith(['sink_faucet_target'], { min_permille: 0, max_permille: 600 }),
      ).not.toEqual([])
      expect(issuesWith(['sink_faucet_target'], { min_permille: 300 })).toEqual([
        'sink_faucet_target.max_permille: Invalid input: expected number, received undefined',
      ])
      expect(
        issuesWith(['sink_faucet_target'], { min_permille: 300, max_permille: 600, ratio: 1 }),
      ).toEqual(['sink_faucet_target: Unrecognized key: "ratio"'])
    })
  })
})

describe('templatePriceRange', () => {
  const ownerRange = { min_price_permille: 500, max_price_permille: 2000 }

  it('gives the ranges of ADR-0011 for the first values', () => {
    expect(templatePriceRange(3000, ownerRange)).toEqual({ minCredits: 1500, maxCredits: 6000 })
    expect(templatePriceRange(2400, ownerRange)).toEqual({ minCredits: 1200, maxCredits: 4800 })
  })

  it('rounds the minimum up and the maximum down', () => {
    expect(templatePriceRange(101, ownerRange)).toEqual({ minCredits: 51, maxCredits: 202 })
    expect(templatePriceRange(333, { min_price_permille: 1001, max_price_permille: 1501 })).toEqual(
      { minCredits: 334, maxCredits: 499 },
    )
  })
})

describe('minUnitsInTargetBand', () => {
  it('is ceil(1000 / (1000 - target))', () => {
    expect(minUnitsInTargetBand(850)).toBe(7)
    expect(minUnitsInTargetBand(500)).toBe(2)
    expect(minUnitsInTargetBand(875)).toBe(8)
    expect(minUnitsInTargetBand(900)).toBe(10)
  })
})

describe('cyclerPathExtremes', () => {
  const square = { min_x: 0, max_x: 10_000, min_y: 0, max_y: 10_000 }
  const weekMinutes = 7 * 24 * 60

  it('is a week of seven days', () => {
    expect(CONTRACT_WEEK_MS).toBe(604_800_000)
  })

  it('gives the 10,000 to about 12,806 units of ADR-0011 on the first map and margin', () => {
    const extremes = cyclerPathExtremes(square, 100)
    expect(extremes.shortestUnits).toBe(10_000)
    expect(extremes.longestUnits).toBeCloseTo(Math.sqrt(10_000 ** 2 + 8_000 ** 2), 9)
    expect(extremes.longestUnits).toBeCloseTo(12_806.248, 3)
    expect(extremes.lowestSpeedUnitsPerMin).toBeCloseTo(10_000 / weekMinutes, 12)
    expect(extremes.highestSpeedUnitsPerMin).toBeCloseTo(extremes.longestUnits / weekMinutes, 12)
    // The 0.99 to 1.27 units per minute of ADR-0011, section 2.
    expect(extremes.lowestSpeedUnitsPerMin.toFixed(2)).toBe('0.99')
    expect(extremes.highestSpeedUnitsPerMin.toFixed(2)).toBe('1.27')
  })

  it('takes the shorter side and the longer diagonal of a map that is not square', () => {
    const wide = { min_x: -5_000, max_x: 15_000, min_y: 0, max_y: 10_000 }
    const extremes = cyclerPathExtremes(wide, 0)
    expect(extremes.shortestUnits).toBe(10_000)
    // South to north across a width of 20,000: sqrt(10,000^2 + 20,000^2).
    expect(extremes.longestUnits).toBeCloseTo(Math.sqrt(5e8), 6)
  })

  it('bounds every path drawn between opposite sides with the margin', () => {
    const bounds = { min_x: 0, max_x: 12_000, min_y: 0, max_y: 7_000 }
    const margin = 150
    const { shortestUnits, longestUnits } = cyclerPathExtremes(bounds, margin)
    const m = margin / 1000
    const width = bounds.max_x - bounds.min_x
    const height = bounds.max_y - bounds.min_y
    // A deterministic grid of side fractions in [m, 1 - m], the ends included.
    const fractions = Array.from({ length: 21 }, (_, index) => m + ((1 - 2 * m) * index) / 20)
    let longestSeen = 0
    let shortestSeen = Infinity
    for (const entry of fractions) {
      for (const exit of fractions) {
        for (const length of [
          Math.sqrt(width ** 2 + ((exit - entry) * height) ** 2),
          Math.sqrt(height ** 2 + ((exit - entry) * width) ** 2),
        ]) {
          longestSeen = Math.max(longestSeen, length)
          shortestSeen = Math.min(shortestSeen, length)
        }
      }
    }
    expect(shortestSeen).toBe(shortestUnits)
    expect(longestSeen).toBeCloseTo(longestUnits, 6)
  })
})

describe('weeklyBudgetPerDailyActivePlayer', () => {
  it('adds up every base_budget_credits: 8,100,000 credits with the values of the balancing pass', () => {
    const config = contractsConfigSchema.parse(realContracts())
    expect(weeklyBudgetPerDailyActivePlayer(config)).toBe(8_100_000)
  })

  it('counts every template of every issuer', () => {
    expect(
      weeklyBudgetPerDailyActivePlayer({
        issuers: [
          { templates: [{ base_budget_credits: 10 }, { base_budget_credits: 20 }] },
          { templates: [{ base_budget_credits: 5 }] },
        ],
      }),
    ).toBe(35)
  })
})
