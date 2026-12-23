import type { GameConfig } from '@beltwork/game-config'
import { loadGameCatalog } from '@beltwork/game-config/loader'
import { beforeAll, describe, expect, it } from 'vitest'
import { economyReport, type EconomyReport } from './report.js'
import type { HarnessConfig } from './rules.js'
import { runEconomy } from './run.js'

/**
 * The tuning targets of the final balance pass (roadmap item `P8-08`) that only a run of the
 * economy harness can measure, on the repository's config. `economy.test.ts` asserts the rules of
 * the design and no target; this file holds the targets that the pass tuned `contracts.json`
 * toward, each as a constant with a test that the values of before the pass miss it
 * (`gameconfig/README.md`, "Final balance pass"). The runs are deterministic, so a config change
 * that moves a figure across its bound fails here and is fixed in the same pull request (roadmap
 * section 3.2).
 */

/** The weeks of every run of this file: long enough for the rewards to leave their seeds. */
const WEEKS = 12
/** The two numbers of daily active players that the main run of `economy.test.ts` plays. */
const PLAYER_COUNTS = [10, 14] as const
/**
 * The mean reward of a template over a run, as a multiple of its reference value, is the same for
 * every template within this factor: no template is the better one to make for the same bots.
 */
const MAX_SETTLE_MULTIPLE_RATIO = 1.1
/** `base_budget_credits` of before the final balance pass, by resource. */
const BUDGETS_BEFORE_THE_PASS: Readonly<Record<string, number>> = {
  station_parts: 4_500_000,
  rig_kits: 3_600_000,
}

const catalog = await loadGameCatalog()
const config = catalog.config

/** A copy of the repository's config with the contract budgets of before the pass. */
function withBudgetsBeforeThePass(): GameConfig {
  const copy = JSON.parse(JSON.stringify(config)) as GameConfig
  for (const template of copy.contracts.issuers.flatMap((issuer) => issuer.templates)) {
    template.base_budget_credits =
      BUDGETS_BEFORE_THE_PASS[template.resource_id] ?? template.base_budget_credits
  }
  return copy
}

/** The report of a run of the default bots that compete, with a fixed number of players. */
function reportOf(played: HarnessConfig, players: number): EconomyReport {
  return economyReport(
    runEconomy(played, {
      weeks: WEEKS,
      players: { initial: players, changesAtWeek: null, changed: players },
      policy: 'compete',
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

describe('final balance pass: the contract budgets in the harness', () => {
  /** The runs on the repository's config, by number of players. */
  const reports = new Map<number, EconomyReport>()
  /** The settle multiples of the runs with the budgets of before the pass, by number of players. */
  const multiplesBefore = new Map<number, Map<string, number>>()

  beforeAll(() => {
    const changed = withBudgetsBeforeThePass()
    for (const players of PLAYER_COUNTS) {
      reports.set(players, reportOf(config, players))
      multiplesBefore.set(players, settleMultiples(changed, reportOf(changed, players)))
    }
  }, 120_000)

  it('pays every template the same multiple of its reference value, within a tenth', () => {
    expect(reports.size).toBe(PLAYER_COUNTS.length)
    for (const [players, report] of reports) {
      const multiples = settleMultiples(config, report)

      expect(multiples.size, String(players)).toBe(
        config.contracts.issuers.flatMap((issuer) => issuer.templates).length,
      )
      expect(multipleRatio(multiples), String(players)).toBeLessThanOrEqual(
        MAX_SETTLE_MULTIPLE_RATIO,
      )
    }
  })

  it('misses that target with the budgets of before the pass, which paid rig kits more', () => {
    expect(multiplesBefore.size).toBe(PLAYER_COUNTS.length)
    // With 14 players the ratio is 1.07 since the fill target is 700 permille and the cargo of the rigs
    // grows with the docks (2026-12-22), so only the run with 10 shows the miss.
    expect(multipleRatio(multiplesBefore.get(10) ?? new Map())).toBeGreaterThan(
      MAX_SETTLE_MULTIPLE_RATIO,
    )
    for (const [players, multiples] of multiplesBefore) {
      expect(multiples.get('rig_kits'), String(players)).toBeGreaterThan(
        multiples.get('station_parts') ?? Infinity,
      )
    }
  })

  it('keeps every reward inside its price range with both numbers of players', () => {
    // A template whose reward stays at a limit of its range has the wrong budget (`P8-08`).
    for (const [players, report] of reports) {
      expect(report.weeksAtLimit.size, String(players)).toBeGreaterThan(0)
      for (const [resourceId, weeks] of report.weeksAtLimit) {
        expect(weeks, `${resourceId} with ${String(players)} players`).toBe(0)
      }
    }
  })

  it('brackets the seeds: the rewards settle below them with 10 players and above with 14', () => {
    // The seeds are the reference values, so the multiples lie on both sides of 1.
    const [few, many] = PLAYER_COUNTS.map((players) => {
      const report = reports.get(players)
      if (!report) {
        throw new Error(`no run with ${String(players)} players`)
      }
      return settleMultiples(config, report)
    })
    for (const template of config.contracts.issuers.flatMap((issuer) => issuer.templates)) {
      expect(few?.get(template.resource_id), template.resource_id).toBeLessThan(1)
      expect(many?.get(template.resource_id), template.resource_id).toBeGreaterThan(1)
    }
  })
})
