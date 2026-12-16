import { rankContributions } from '@beltwork/domain'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db, pool } from '../db/client.js'
import { accounts, contractContributions, contracts, players } from '../db/schema.js'
import {
  FIRST_TEMPLATE,
  insertContractRow,
  insertIssuingHubs,
  insertWeekRow,
  testContractRules,
  weekAfter,
  weekAt,
} from '../test/contractFixtures.js'
import { beginHeldTransaction, holdCyclerLock } from '../test/rowLocks.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { DrizzleContractRepository } from './contract.repository.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'
const repository = new DrizzleContractRepository()
const WEEK = weekAt('2026-12-16T12:00:00.000Z')
const PATH = { entry: { x: 0, y: 1234.5 }, exit: { x: 10_000, y: 8765.25 } }

/** Expects a statement to be refused by the database with a constraint of the given name. */
async function expectRefusedBy(constraint: string, statement: () => Promise<unknown>) {
  await expect(statement()).rejects.toMatchObject({ cause: { constraint } })
}

async function insertPlayerNamed(displayName: string, id?: string): Promise<string> {
  const [row] = await db
    .insert(players)
    .values({ displayName, ...(id === undefined ? {} : { id }) })
    .returning({ id: players.id })
  if (!row) {
    throw new Error('no player')
  }
  return row.id
}

describe.runIf(runDbTests)('DrizzleContractRepository', () => {
  it('creates one contract account per issuing hub, and finds it on a second call', async () => {
    await clearTestDatabase()
    await insertIssuingHubs()
    const hubId = FIRST_TEMPLATE.hubId

    const first = await db.transaction((tx) => repository.ensureContractAccount(tx, hubId))
    const second = await db.transaction((tx) => repository.ensureContractAccount(tx, hubId))

    expect([first, second]).toEqual([true, false])
    expect(await db.select().from(accounts).where(eq(accounts.kind, 'contract'))).toEqual([
      expect.objectContaining({ kind: 'contract', hubId, playerId: null, balance: 0 }),
    ])
  })

  it('inserts a week with its path once, and finds it, its predecessor and its successors', async () => {
    await clearTestDatabase()
    const earlier = weekAfter(WEEK, -2)

    const id = await db.transaction((tx) => repository.insertWeek(tx, { ...WEEK, path: PATH }))
    const again = await db.transaction((tx) => repository.insertWeek(tx, { ...WEEK, path: PATH }))
    const earlierId = await db.transaction((tx) =>
      repository.insertWeek(tx, { ...earlier, path: PATH }),
    )

    expect(id).not.toBeNull()
    expect(again).toBeNull()
    const stored = { id, ...WEEK, path: PATH }
    await db.transaction(async (tx) => {
      expect(await repository.findWeek(tx, WEEK.opensAt)).toEqual(stored)
      expect(await repository.findWeek(tx, weekAfter(WEEK, 1).opensAt)).toBeNull()
      expect(await repository.findLatestWeekBefore(tx, weekAfter(WEEK, 3).opensAt)).toEqual(stored)
      expect(await repository.findLatestWeekBefore(tx, WEEK.opensAt)).toMatchObject({
        id: earlierId,
      })
      expect(await repository.findLatestWeekBefore(tx, earlier.opensAt)).toBeNull()
      expect(await repository.hasWeekAfter(tx, earlier.opensAt)).toBe(true)
      expect(await repository.hasWeekAfter(tx, WEEK.opensAt)).toBe(false)
    })
  })

  it('refuses a week that does not open on a Monday at 00:00 UTC or does not last seven days', async () => {
    await clearTestDatabase()

    await expectRefusedBy('contract_weeks_iso_week_chk', () =>
      db.transaction((tx) =>
        repository.insertWeek(tx, {
          opensAt: WEEK.opensAt + 3_600_000,
          closesAt: WEEK.closesAt + 3_600_000,
          path: PATH,
        }),
      ),
    )
    await expectRefusedBy('contract_weeks_iso_week_chk', () =>
      db.transaction((tx) =>
        repository.insertWeek(tx, {
          opensAt: WEEK.opensAt,
          closesAt: WEEK.closesAt - 1,
          path: PATH,
        }),
      ),
    )
  })

  it('stores contracts with no progress, lists them by hub and resource, and finds one', async () => {
    await clearTestDatabase()
    await insertIssuingHubs()
    const weekId = await insertWeekRow(WEEK)

    const created = await db.transaction(async (tx) => {
      const rows = []
      for (const template of [...testContractRules.templates].reverse()) {
        rows.push(
          await repository.insertContract(tx, {
            contractWeekId: weekId,
            hubId: template.hubId,
            resourceId: template.resourceId,
            rewardPerUnit: 2_000,
            demandUnits: 100,
            budgetCredits: 200_500,
            activePlayerDays: 7,
          }),
        )
      }
      return rows
    })

    expect(created[0]).toMatchObject({ committedUnits: 0, filledAt: null, budgetCredits: 200_500 })
    const listed = await db.transaction((tx) => repository.listContracts(tx, weekId))
    expect(listed.map((row) => `${row.hubId}/${row.resourceId}`)).toEqual(
      testContractRules.templates.map((t) => `${t.hubId}/${t.resourceId}`).sort(),
    )
    expect(listed).toEqual(expect.arrayContaining(created))
    const [one] = created
    expect(await db.transaction((tx) => repository.findContract(tx, one?.id ?? ''))).toEqual(one)
    expect(
      await db.transaction((tx) =>
        repository.findContract(tx, '00000000-0000-4000-8000-000000000000'),
      ),
    ).toBeNull()
  })

  it('refuses a second contract of a template in a week, progress above the demand, and a filled_at that does not match the progress', async () => {
    await clearTestDatabase()
    await insertIssuingHubs()
    const weekId = await insertWeekRow(WEEK)
    const contractId = await insertContractRow({
      contractWeekId: weekId,
      rewardPerUnit: 2_000,
      demandUnits: 100,
    })

    await expectRefusedBy('contracts_week_hub_resource_unique_idx', () =>
      insertContractRow({ contractWeekId: weekId, rewardPerUnit: 2_000, demandUnits: 100 }),
    )
    await expectRefusedBy('contracts_committed_units_chk', () =>
      db
        .update(contracts)
        .set({ committedUnits: 101, filledAt: new Date(WEEK.opensAt) })
        .where(eq(contracts.id, contractId)),
    )
    await expectRefusedBy('contracts_filled_at_chk', () =>
      db.update(contracts).set({ committedUnits: 100 }).where(eq(contracts.id, contractId)),
    )
    await expectRefusedBy('contracts_filled_at_chk', () =>
      db
        .update(contracts)
        .set({ committedUnits: 99, filledAt: new Date(WEEK.opensAt) })
        .where(eq(contracts.id, contractId)),
    )
    await db
      .update(contracts)
      .set({ committedUnits: 100, filledAt: new Date(WEEK.opensAt + 1) })
      .where(eq(contracts.id, contractId))
  })

  it("finds a template's latest contract in an earlier week, and none of another template or of a later week", async () => {
    await clearTestDatabase()
    await insertIssuingHubs()
    const older = await insertWeekRow(weekAfter(WEEK, -3))
    const previous = await insertWeekRow(weekAfter(WEEK, -1))
    const current = await insertWeekRow(WEEK)
    await insertContractRow({ contractWeekId: older, rewardPerUnit: 1_500, demandUnits: 10 })
    const filledAt = new Date(weekAfter(WEEK, -1).opensAt + 5_000)
    const previousId = await insertContractRow({
      contractWeekId: previous,
      rewardPerUnit: 2_500,
      demandUnits: 40,
      committedUnits: 40,
      filledAt,
    })
    await insertContractRow({ contractWeekId: current, rewardPerUnit: 3_000, demandUnits: 50 })

    await db.transaction(async (tx) => {
      expect(await repository.findPredecessorContract(tx, FIRST_TEMPLATE, WEEK.opensAt)).toEqual(
        expect.objectContaining({
          id: previousId,
          rewardPerUnit: 2_500,
          demandUnits: 40,
          committedUnits: 40,
          filledAt: filledAt.getTime(),
          weekOpensAt: weekAfter(WEEK, -1).opensAt,
        }),
      )
      expect(
        await repository.findPredecessorContract(tx, FIRST_TEMPLATE, weekAfter(WEEK, -3).opensAt),
      ).toBeNull()
      expect(
        await repository.findPredecessorContract(
          tx,
          { hubId: FIRST_TEMPLATE.hubId, resourceId: 'not_a_template' },
          weekAfter(WEEK, 1).opensAt,
        ),
      ).toBeNull()
    })
  })

  it('reads the leaderboard in the order of rankContributions, a page at a time, with a deleted player last among equals', async () => {
    await clearTestDatabase()
    await insertIssuingHubs()
    const weekId = await insertWeekRow(WEEK)
    const contractId = await insertContractRow({
      contractWeekId: weekId,
      rewardPerUnit: 2_000,
      demandUnits: 1_000,
      committedUnits: 75,
    })
    const at = (minutes: number) => new Date(WEEK.opensAt + minutes * 60_000)
    const ids = {
      big: await insertPlayerNamed('Big', '00000000-0000-4000-8000-00000000000b'),
      early: await insertPlayerNamed('Early', '00000000-0000-4000-8000-00000000000e'),
      tieLow: await insertPlayerNamed('Tie Low', '00000000-0000-4000-8000-000000000001'),
      tieHigh: await insertPlayerNamed('Tie High', '00000000-0000-4000-8000-000000000002'),
      gone: await insertPlayerNamed('Gone', '00000000-0000-4000-8000-000000000000'),
    }
    const rows = [
      { playerId: ids.tieHigh, units: 10, reachedAt: at(30) },
      { playerId: ids.big, units: 30, reachedAt: at(90) },
      { playerId: ids.gone, units: 10, reachedAt: at(30) },
      { playerId: ids.early, units: 15, reachedAt: at(10) },
      { playerId: ids.tieLow, units: 10, reachedAt: at(30) },
    ]
    await db.insert(contractContributions).values(rows.map((row) => ({ contractId, ...row })))
    await db.delete(players).where(eq(players.id, ids.gone))

    const read = (offset: number, limit: number) =>
      db.transaction((tx) => repository.readLeaderboard(tx, contractId, { offset, limit }))
    const whole = await read(0, 10)

    const ranked = rankContributions(
      rows
        .filter((row) => row.playerId !== ids.gone)
        .map((row) => ({ ...row, reachedAt: row.reachedAt.getTime() })),
    )
    expect(whole.totalContributors).toBe(5)
    expect(whole.entries.slice(0, 4).map(({ rank, playerId }) => ({ rank, playerId }))).toEqual(
      ranked.map(({ rank, playerId }) => ({ rank, playerId })),
    )
    expect(whole.entries.map((entry) => entry.displayName)).toEqual([
      'Big',
      'Early',
      'Tie Low',
      'Tie High',
      null,
    ])
    expect(whole.entries[4]).toEqual({
      rank: 5,
      playerId: null,
      displayName: null,
      units: 10,
      reachedAt: at(30).getTime(),
    })
    const page = await read(1, 2)
    expect(page).toEqual({ totalContributors: 5, entries: whole.entries.slice(1, 3) })
  })

  it("lists the contracts a player delivered to whose week closed in a range, with the board's size", async () => {
    await clearTestDatabase()
    await insertIssuingHubs()
    const earlier = weekAfter(WEEK, -1)
    const later = weekAfter(WEEK, 1)
    const earlierId = await insertWeekRow(earlier)
    const weekId = await insertWeekRow(WEEK)
    const laterId = await insertWeekRow(later)
    const contractIn = (contractWeekId: string) =>
      insertContractRow({ contractWeekId, rewardPerUnit: 100, demandUnits: 50, committedUnits: 0 })
    const contractIds = {
      earlier: await contractIn(earlierId),
      week: await contractIn(weekId),
      later: await contractIn(laterId),
    }
    const me = await insertPlayerNamed('Me')
    const other = await insertPlayerNamed('Other')
    const reachedAt = new Date(earlier.opensAt)
    await db.insert(contractContributions).values([
      { contractId: contractIds.earlier, playerId: me, units: 5, reachedAt },
      { contractId: contractIds.week, playerId: me, units: 5, reachedAt },
      { contractId: contractIds.week, playerId: other, units: 9, reachedAt },
      { contractId: contractIds.later, playerId: me, units: 5, reachedAt },
    ])

    // Only the week that closes after `after` and at or before `until` counts.
    const listed = await db.transaction((tx) =>
      repository.listDeliveredContractsClosedIn(tx, me, {
        after: earlier.closesAt,
        until: WEEK.closesAt,
      }),
    )
    expect(listed).toEqual([
      {
        contract: expect.objectContaining({ id: contractIds.week, rewardPerUnit: 100 }) as unknown,
        closesAt: WEEK.closesAt,
        totalContributors: 2,
      },
    ])
    const ofOther = await db.transaction((tx) =>
      repository.listDeliveredContractsClosedIn(tx, other, {
        after: WEEK.closesAt,
        until: later.closesAt,
      }),
    )
    expect(ofOther).toEqual([])
  })

  it('locks a week with the cycler lock, and an insert that references the locked week does not wait', async () => {
    await clearTestDatabase()
    await insertIssuingHubs()
    const weekId = await insertWeekRow(WEEK)
    expect(
      await db.transaction((tx) => repository.lockWeek(tx, '00000000-0000-4000-8000-000000000000')),
    ).toBe(false)

    const held = await holdCyclerLock(weekId)
    try {
      const insert = await beginHeldTransaction()
      try {
        // A short lock timeout turns a wait into an error instead of a hang.
        await insert.query(`set local lock_timeout = '1s'`)
        await insert.query(
          `insert into contracts (contract_week_id, hub_id, resource_id, reward_per_unit, demand_units, budget_credits, active_player_days)
           values ($1, $2, $3, 2000, 10, 20000, 7)`,
          [weekId, FIRST_TEMPLATE.hubId, FIRST_TEMPLATE.resourceId],
        )
      } finally {
        await insert.commit()
      }
    } finally {
      await held.commit()
    }

    const [count] = (
      await pool.query<{ count: string }>(
        'select count(*) from contracts where contract_week_id = $1',
        [weekId],
      )
    ).rows
    expect(count?.count).toBe('1')
  })
})
