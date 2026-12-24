import { loadGameCatalog } from '@beltwork/game-config/loader'
import { beforeAll, describe, expect, it } from 'vitest'
import { economyReport, type EconomyReport } from './report.js'
import type { HarnessConfig } from './rules.js'
import { runEconomy } from './run.js'

/**
 * What only a run of the economy harness can measure about the contract budgets of
 * `contracts.json`, on the repository's config. `economy.test.ts` asserts the rules of the design;
 * this file holds the figures of the balance.
 *
 * The final balance pass (roadmap item `P8-08`) tuned the budgets so that every template paid the
 * same multiple of its reference value, with bots that played by rules written for the harness.
 * The harness now plays the bots of the live game, which supply fewer units, and the budgets were
 * tuned again for them on 2026-12-24, from 5,000,000 and 3,100,000 credits to 2,300,000 for
 * station parts and 2,700,000 for rig kits. Measured over 12 weeks, station parts pay 0.97 times
 * their reference value with 10 players and 1.25 with 14, and rig kits 1.01 and 1.22. The figures
 * move by a few hundredths with any change to the bots.
 */

/** The weeks of every run of this file: long enough for the rewards to leave their seeds. */
const WEEKS = 12
/** The two numbers of daily active players that the main run of `economy.test.ts` plays. */
const PLAYER_COUNTS = [10, 14] as const
/**
 * The target of the balance pass: the mean reward of a template over a run, as a multiple of its
 * reference value, is the same for every template within this factor, so that no template is the
 * better one to make.
 */
const MAX_SETTLE_MULTIPLE_RATIO = 1.1
/** The budgets of the final balance pass, tuned for the bots written for the harness. */
const BUDGETS_OF_THE_PASS: Readonly<Record<string, number>> = {
  station_parts: 5_000_000,
  rig_kits: 3_100_000,
}

const catalog = await loadGameCatalog()
const config = catalog.config

/** The report of a run of the default bots, with a fixed number of players. */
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
 *
 * @param played The config the run played.
 * @param report The report of the run.
 * @returns The multiple, by resource id.
 * @throws Error when a contract requests a resource the config does not have.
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

/** The largest multiple of a run divided by its smallest. */
function multipleRatio(multiples: ReadonlyMap<string, number>): number {
  const values = [...multiples.values()]
  return Math.max(...values) / Math.min(...values)
}

describe('the contract budgets in the harness', () => {
  /** The settle multiples of the runs on the repository's config, by number of players. */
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
    // A template whose reward stays at a limit of its range has the wrong budget (`P8-08`).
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

  it('pays every template the same multiple of its reference value, within a factor of 1.1', () => {
    for (const [players, byResource] of multiples) {
      expect(multipleRatio(byResource), String(players)).toBeLessThanOrEqual(
        MAX_SETTLE_MULTIPLE_RATIO,
      )
    }
  })

  it('misses that target with the budgets of the final balance pass: station parts pay more', async () => {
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

    expect(multipleRatio(byResource)).toBeGreaterThan(MAX_SETTLE_MULTIPLE_RATIO)
    expect(byResource.get('station_parts')).toBeGreaterThan(byResource.get('rig_kits') ?? Infinity)
  }, 60_000)
})
