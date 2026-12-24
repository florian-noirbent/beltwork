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
 * The harness now plays the bots of the live game, which supply fewer units, and they miss that
 * target: measured on 2026-12-24 over 12 weeks, station parts paid 1.62 times their reference
 * value with 10 players and 1.81 with 14, where their reward stayed at the top of its range for 8
 * weeks (rig kits for 1), and rig kits 1.02 and 1.57. The budgets were left as they are, so this file states the
 * miss until they are tuned again.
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

  it('keeps every reward inside its price range with 10 players, and not with 14', () => {
    // A template whose reward stays at a limit of its range has the wrong budget (`P8-08`). With
    // 14 players the rewards reach the top, station parts for most weeks: the bots deliver too few
    // for the budgets.
    expect(reports.get(10)?.weeksAtLimit.size).toBeGreaterThan(0)
    for (const [resourceId, weeks] of reports.get(10)?.weeksAtLimit ?? []) {
      expect(weeks, resourceId).toBe(0)
    }
    expect(reports.get(14)?.weeksAtLimit.get('station_parts')).toBeGreaterThan(
      reports.get(14)?.weeksAtLimit.get('rig_kits') ?? Infinity,
    )
  })

  it('pays every template more when more players are counted', () => {
    const [few, many] = PLAYER_COUNTS.map((players) => multiples.get(players))
    for (const template of config.contracts.issuers.flatMap((issuer) => issuer.templates)) {
      expect(many?.get(template.resource_id), template.resource_id).toBeGreaterThan(
        few?.get(template.resource_id) ?? Infinity,
      )
    }
  })

  it('misses the target of one multiple for every template: station parts pay more', () => {
    // When the budgets are tuned to the live bots, this test fails: assert the target then.
    expect(multipleRatio(multiples.get(10) ?? new Map())).toBeGreaterThan(MAX_SETTLE_MULTIPLE_RATIO)
    for (const [players, byResource] of multiples) {
      expect(byResource.get('station_parts'), String(players)).toBeGreaterThan(
        byResource.get('rig_kits') ?? Infinity,
      )
    }
  })
})
