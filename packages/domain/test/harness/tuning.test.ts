import { loadGameCatalog } from '@beltwork/game-config/loader'
import { beforeAll, describe, expect, it } from 'vitest'
import { economyReport, type EconomyReport } from './report.js'
import type { HarnessConfig } from './rules.js'
import { runEconomy } from './run.js'

/**
 * What only a run of the economy harness can measure about the contract budgets, on the
 * repository's config. The budgets are tuned to the live bots the harness plays: over 12 weeks
 * station parts pay 1.04 times their reference value with 10 players and 1.21 with 14, rig kits
 * 1.12 and 1.28. Any change to the bots or to the new station moves these by up to 0.2.
 */

/** Long enough for the rewards to leave their seeds. */
const WEEKS = 12
/** As in the main run of `economy.test.ts`. */
const PLAYER_COUNTS = [10, 14] as const
/**
 * The mean reward of a template over a run, as a multiple of its reference value, should be the
 * same for every template within this factor, so that no template is the better one to make. Runs of
 * 8 to 16 players spread from 1.00 to 1.08, and up to 1.21 before the limit of three rigs and freighters.
 */
const MAX_SETTLE_MULTIPLE_RATIO = 1.2
/**
 * Tuned with scripted bots that supplied more units than the live bots. Doubled since then, as the
 * templates take turns.
 */
const BUDGETS_OF_THE_PASS: Readonly<Record<string, number>> = {
  station_parts: 10_000_000,
  rig_kits: 6_200_000,
}

const catalog = await loadGameCatalog()
const config = catalog.config

/** The default bots, with a fixed number of players. */
async function reportOf(played: HarnessConfig, players: number): Promise<EconomyReport> {
  return economyReport(
    await runEconomy(played, {
      weeks: WEEKS,
      players: { initial: players, changesAtWeek: null, changed: players },
    }),
  )
}

/**
 * The mean reward of every template over a run, as a multiple of the reference value of its
 * resource.
 */
function settleMultiples(played: HarnessConfig, report: EconomyReport): Map<string, number> {
  const rewards = new Map<string, number[]>()
  for (const week of report.weeks) {
    for (const contract of week.contracts) {
      rewards.set(contract.resourceId, [
        ...(rewards.get(contract.resourceId) ?? []),
        contract.rewardPerUnit,
      ])
    }
  }
  return new Map(
    [...rewards].map(([resourceId, values]) => {
      const reference = played.resources.resources.find(
        (resource) => resource.id === resourceId,
      )?.base_value_credits
      if (reference === undefined) {
        throw new Error(`the config has no resource ${resourceId}`)
      }
      const mean = values.reduce((total, value) => total + value, 0) / values.length
      return [resourceId, mean / reference]
    }),
  )
}

/** The largest divided by the smallest. */
function multipleRatio(multiples: ReadonlyMap<string, number>): number {
  const values = [...multiples.values()]
  return Math.max(...values) / Math.min(...values)
}

describe('the contract budgets in the harness', () => {
  /** By number of players. */
  const multiples = new Map<number, Map<string, number>>()
  const reports = new Map<number, EconomyReport>()

  beforeAll(async () => {
    for (const players of PLAYER_COUNTS) {
      const report = await reportOf(config, players)
      reports.set(players, report)
      multiples.set(players, settleMultiples(config, report))
    }
  }, 120_000)

  it('keeps every reward inside its price range', () => {
    // A template whose reward stays at a limit of its range has the wrong budget.
    for (const players of PLAYER_COUNTS) {
      expect(reports.get(players)?.weeksAtLimit.size).toBeGreaterThan(0)
      for (const [resourceId, weeks] of reports.get(players)?.weeksAtLimit ?? []) {
        expect(weeks, `${resourceId} with ${players}`).toBe(0)
      }
    }
  })

  it('pays every template more when more players are counted', () => {
    const [few, many] = PLAYER_COUNTS.map((players) => multiples.get(players))
    for (const template of config.contracts.issuers.flatMap((issuer) => issuer.templates)) {
      expect(many?.get(template.resource_id), template.resource_id).toBeGreaterThan(
        few?.get(template.resource_id) ?? Infinity,
      )
    }
  })

  it('pays every template the same multiple of its reference value, within a factor of 1.2', () => {
    for (const [players, byResource] of multiples) {
      expect(multipleRatio(byResource), String(players)).toBeLessThanOrEqual(
        MAX_SETTLE_MULTIPLE_RATIO,
      )
    }
  })

  it('is further from equal with the budgets of the final balance pass: station parts pay more', async () => {
    const before: HarnessConfig = {
      ...config,
      contracts: {
        ...config.contracts,
        issuers: config.contracts.issuers.map((issuer) => ({
          ...issuer,
          templates: issuer.templates.map((template) => ({
            ...template,
            base_budget_credits:
              BUDGETS_OF_THE_PASS[template.resource_id] ?? template.base_budget_credits,
          })),
        })),
      },
    }

    const byResource = settleMultiples(before, await reportOf(before, 10))

    // With 10 players, 1.19 against 1.01. With up to five rigs and freighters it was above the factor of 1.2.
    const today = multiples.get(10)
    expect(multipleRatio(byResource)).toBeGreaterThan(multipleRatio(today ?? new Map()))
    expect(byResource.get('station_parts')).toBeGreaterThan(byResource.get('rig_kits') ?? Infinity)
  }, 60_000)
})
