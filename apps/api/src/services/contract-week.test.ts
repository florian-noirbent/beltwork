import { cyclerPath, sizeContract, targetFillMs, type ContractWeek } from '@beltwork/domain'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { ContractWeekRules } from '../application/contract/contract-rules.js'
import { currentContractWeek } from '../application/contract/current-contract-week.js'
import type { StoredContract } from '../application/ports/contract-repository.js'
import { db } from '../db/client.js'
import { contracts, players, stationBuildings, stations } from '../db/schema.js'
import {
  contractOf,
  ensureTestWeek,
  FIRST_TEMPLATE,
  insertContractRow,
  insertDailyPlayers,
  insertIssuingHubs,
  insertWeekRow,
  snapshotContractRows,
  testContractRules,
  weekAfter,
  weekAt,
} from '../test/contractFixtures.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { testGameCatalog } from '../test/testGameConfig.js'
import { contractPorts } from './contract.service.js'

/**
 * The creation of a contract week (`ensureContractWeek`, `currentContractWeek`) on the Postgres
 * adapters, with rows inserted by the test. The world-scoped event that calls it is covered by
 * `contract-week-open.test.ts`.
 */

const runDbTests = process.env.RUN_DB_TESTS === '1'
const WEEK = weekAt('2026-12-16T12:00:00.000Z')
const PREVIOUS = weekAfter(WEEK, -1)
const DAY_MS = 86_400_000
const rules = testContractRules
const floorDays = 7 * rules.minDailyActivePlayers

/** A world with the issuing hubs and nothing else. */
async function emptyWorld() {
  await clearTestDatabase()
  await insertIssuingHubs()
}

/** The terms the domain gives the first template for a predecessor and a count. */
function expectedTerms(
  previous: Parameters<typeof sizeContract>[0]['previous'],
  countedPlayerDays: number,
) {
  return sizeContract({
    previous,
    priceRange: FIRST_TEMPLATE.priceRange,
    controller: FIRST_TEMPLATE.controller,
    baseBudgetCredits: FIRST_TEMPLATE.baseBudgetCredits,
    countedPlayerDays,
    minDailyActivePlayers: rules.minDailyActivePlayers,
  })
}

/**
 * Inserts last week's contract of the first template with the seed reward and the budget of the
 * floor, and the given progress.
 */
async function insertPredecessor(progress: { committedUnits: number; filledAfterMs?: number }) {
  const weekId = await insertWeekRow(PREVIOUS)
  const terms = expectedTerms(null, 0)
  await insertContractRow({
    contractWeekId: weekId,
    rewardPerUnit: terms.rewardPerUnit,
    demandUnits: terms.demandUnits,
    budgetCredits: terms.budgetCredits,
    committedUnits: progress.committedUnits,
    filledAt:
      progress.filledAfterMs === undefined
        ? null
        : new Date(PREVIOUS.opensAt + progress.filledAfterMs),
  })
  return terms
}

async function createdContract(week: ContractWeek = WEEK) {
  const outcome = await ensureTestWeek(week)
  if (outcome.kind !== 'created') {
    throw new Error(`expected the week to be created, got ${outcome.kind}`)
  }
  return contractOf(outcome.week.id)
}

/** What a stored contract was created with and its progress, without its ids, to compare two databases. */
function termsOf(contract: StoredContract) {
  return {
    hubId: contract.hubId,
    resourceId: contract.resourceId,
    rewardPerUnit: contract.rewardPerUnit,
    demandUnits: contract.demandUnits,
    budgetCredits: contract.budgetCredits,
    activePlayerDays: contract.activePlayerDays,
    committedUnits: contract.committedUnits,
    filledAt: contract.filledAt,
  }
}

describe.runIf(runDbTests)('ensureContractWeek', () => {
  it('creates the week with the path of cyclerPath and one contract per template at its seed, from the floor of the count', async () => {
    await emptyWorld()

    const outcome = await ensureTestWeek(WEEK)

    expect(outcome.kind).toBe('created')
    if (outcome.kind !== 'created') {
      return
    }
    const drawn = cyclerPath(rules.cyclerSeed, WEEK, rules.worldBounds, rules.edgeMarginPermille)
    expect(outcome.week).toEqual({
      id: (await snapshotContractRows()).weeks[0]?.id,
      ...WEEK,
      path: { entry: drawn.entry, exit: drawn.exit },
    })
    expect(outcome.contracts).toHaveLength(rules.templates.length)
    for (const template of rules.templates) {
      const contract = await contractOf(outcome.week.id, template)
      const budget = Math.floor((template.baseBudgetCredits * floorDays) / 7)
      expect(contract).toMatchObject({
        rewardPerUnit: template.controller.seedPriceCredits,
        activePlayerDays: floorDays,
        budgetCredits: budget,
        demandUnits: Math.floor(budget / template.controller.seedPriceCredits),
        committedUnits: 0,
        filledAt: null,
      })
    }
  })

  it('follows a partly filled predecessor with a higher reward and a smaller demand', async () => {
    await emptyWorld()
    const previous = await insertPredecessor({ committedUnits: 2 })

    const contract = await createdContract()

    expect(contract.rewardPerUnit).toBeGreaterThan(previous.rewardPerUnit)
    expect(contract.demandUnits).toBeLessThan(previous.demandUnits)
    expect(termsOf(contract)).toMatchObject(
      expectedTerms(
        {
          rewardPerUnit: previous.rewardPerUnit,
          demandUnits: previous.demandUnits,
          committedUnits: 2,
          filledAfterMs: null,
        },
        0,
      ),
    )
  })

  it('follows a predecessor filled early with a lower reward and a larger demand', async () => {
    await emptyWorld()
    const filledAfterMs = 2 * DAY_MS
    const terms = expectedTerms(null, 0)
    const previousFilled = await insertPredecessor({
      committedUnits: terms.demandUnits,
      filledAfterMs,
    })

    const contract = await createdContract()

    expect(contract.rewardPerUnit).toBeLessThan(previousFilled.rewardPerUnit)
    expect(contract.demandUnits).toBeGreaterThan(previousFilled.demandUnits)
    expect(termsOf(contract)).toMatchObject(
      expectedTerms(
        {
          rewardPerUnit: previousFilled.rewardPerUnit,
          demandUnits: previousFilled.demandUnits,
          committedUnits: previousFilled.demandUnits,
          filledAfterMs,
        },
        0,
      ),
    )
  })

  it('repeats a predecessor filled after the target time', async () => {
    await emptyWorld()
    const terms = expectedTerms(null, 0)
    const previous = await insertPredecessor({
      committedUnits: terms.demandUnits,
      filledAfterMs: targetFillMs(FIRST_TEMPLATE.controller),
    })

    const contract = await createdContract()

    expect(contract).toMatchObject({
      rewardPerUnit: previous.rewardPerUnit,
      demandUnits: previous.demandUnits,
      budgetCredits: previous.budgetCredits,
    })
  })

  it('gives twice the budget and the same reward for twice the active player days', async () => {
    await emptyWorld()
    await insertDailyPlayers(WEEK, 3)
    const three = await createdContract()
    await emptyWorld()
    await insertDailyPlayers(WEEK, 6)
    const six = await createdContract()

    expect(three.activePlayerDays).toBe(21)
    expect(six.activePlayerDays).toBe(42)
    expect(six.budgetCredits).toBe(2 * three.budgetCredits)
    expect(six.rewardPerUnit).toBe(three.rewardPerUnit)
    expect(six.demandUnits).toBe(Math.floor(six.budgetCredits / six.rewardPerUnit))
  })

  it('counts a registered player whose station is below the Trade Dock gate', async () => {
    await emptyWorld()
    await insertDailyPlayers(WEEK, 2)
    const [player] = await db.select({ id: players.id }).from(players).limit(1)
    const [station] = await db
      .insert(stations)
      .values({ playerId: player?.id ?? '', x: 100, y: 100 })
      .returning({ id: stations.id })
    expect(
      await db
        .select()
        .from(stationBuildings)
        .where(eq(stationBuildings.stationId, station?.id ?? '')),
    ).toEqual([])

    const contract = await createdContract()

    expect(contract.activePlayerDays).toBe(14)
  })

  it('gives the same week whether it is created at the boundary, two days later or by a read', async () => {
    const created = []
    for (const now of [WEEK.opensAt, WEEK.opensAt + 2 * DAY_MS, WEEK.closesAt - 1]) {
      await emptyWorld()
      await insertDailyPlayers(WEEK, 2)
      await insertPredecessor({ committedUnits: 3 })
      const week = await currentContractWeek(
        contractPorts({ db, catalog: testGameCatalog }),
        rules,
        now,
      )
      if (week === null) {
        throw new Error('no current week')
      }
      created.push({ path: week.path, contract: termsOf(await contractOf(week.id)) })
    }

    expect(created[1]).toEqual(created[0])
    expect(created[2]).toEqual(created[0])
  })

  it('reads an existing week without creating anything, and a change of the config afterwards alters no row', async () => {
    await emptyWorld()
    await ensureTestWeek(WEEK)
    const before = await snapshotContractRows()
    const changed: ContractWeekRules = {
      ...rules,
      cyclerSeed: `${rules.cyclerSeed}-changed`,
      edgeMarginPermille: rules.edgeMarginPermille + 50,
      worldBounds: { minX: -5_000, maxX: 5_000, minY: 0, maxY: 20_000 },
      minDailyActivePlayers: rules.minDailyActivePlayers + 4,
      templates: rules.templates.map((template) => ({
        ...template,
        baseBudgetCredits: template.baseBudgetCredits * 2,
      })),
    }

    const again = await ensureTestWeek(WEEK, changed)
    const read = await currentContractWeek(
      contractPorts({ db, catalog: testGameCatalog }),
      changed,
      WEEK.opensAt + DAY_MS,
    )

    expect(again.kind).toBe('existing')
    expect(read).toEqual(again.kind === 'existing' ? again.week : null)
    expect(await snapshotContractRows()).toEqual(before)
  })

  it('leaves the rows of a closed week unchanged when it creates the next', async () => {
    await emptyWorld()
    const first = await ensureTestWeek(PREVIOUS)
    if (first.kind !== 'created') {
      throw new Error('the first week was not created')
    }
    const firstContract = await contractOf(first.week.id)
    await db.update(contracts).set({ committedUnits: 5 }).where(eq(contracts.id, firstContract.id))
    const before = await snapshotContractRows()

    const next = await ensureTestWeek(WEEK)

    expect(next.kind).toBe('created')
    const after = await snapshotContractRows()
    expect(after.weeks.slice(0, 1)).toEqual(before.weeks)
    expect(after.contracts.filter((row) => row.contractWeekId === first.week.id)).toEqual(
      before.contracts,
    )
  })

  it('creates only the week asked for after a gap, from the latest contracts that exist', async () => {
    await emptyWorld()
    await insertPredecessor({ committedUnits: 4 })
    const late = weekAfter(WEEK, 2)

    const outcome = await ensureTestWeek(late)

    const { weeks } = await snapshotContractRows()
    expect(weeks.map((week) => week.opensAt.getTime())).toEqual([PREVIOUS.opensAt, late.opensAt])
    expect(outcome.kind).toBe('created')
    const previous = expectedTerms(null, 0)
    expect(termsOf(await createdOrExisting(late))).toMatchObject(
      expectedTerms(
        {
          rewardPerUnit: previous.rewardPerUnit,
          demandUnits: previous.demandUnits,
          committedUnits: 4,
          filledAfterMs: null,
        },
        0,
      ),
    )
  })

  it('creates no week when a later week exists', async () => {
    await emptyWorld()
    await ensureTestWeek(WEEK)
    const before = await snapshotContractRows()

    expect(await ensureTestWeek(PREVIOUS)).toEqual({ kind: 'superseded' })
    expect(
      await currentContractWeek(
        contractPorts({ db, catalog: testGameCatalog }),
        rules,
        PREVIOUS.opensAt,
      ),
    ).toBeNull()
    expect(await snapshotContractRows()).toEqual(before)
  })

  it('creates one week and one set of contracts for two callers at once, with a predecessor and for the first week of a world', async () => {
    for (const withPredecessor of [true, false]) {
      await emptyWorld()
      if (withPredecessor) {
        await insertPredecessor({ committedUnits: 1 })
      }

      const outcomes = await Promise.all([ensureTestWeek(WEEK), ensureTestWeek(WEEK)])

      expect(outcomes.map((outcome) => outcome.kind).sort()).toEqual(['created', 'existing'])
      const { weeks, contracts: rows } = await snapshotContractRows()
      expect(weeks).toHaveLength(withPredecessor ? 2 : 1)
      expect(rows).toHaveLength(rules.templates.length + (withPredecessor ? 1 : 0))
      const ids = outcomes.map((outcome) =>
        outcome.kind === 'superseded' ? null : outcome.week.id,
      )
      expect(ids[0]).toBe(ids[1])
    }
  })
})

async function createdOrExisting(week: ContractWeek) {
  const outcome = await ensureTestWeek(week)
  if (outcome.kind === 'superseded') {
    throw new Error('the week was superseded')
  }
  return contractOf(outcome.week.id)
}
