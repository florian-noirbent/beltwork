import type { NetWorthValuation } from '@beltwork/domain'
import { asc, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import {
  netWorthValuationFromCatalog,
  recountStationNetWorths,
} from '../application/leaderboard/station-net-worth.js'
import { createStationPorts } from '../app-services.js'
import { db } from '../db/client.js'
import { keyShareStationBatch, lockStationNetWorthRows } from '../db/row-locks.js'
import { players, stationNetWorth } from '../db/schema.js'
import { DrizzleStationNetWorthRecount } from '../infra/station-net-worth-recount.js'
import { DrizzleStationNetWorths } from '../infra/station-net-worths.js'
import { expectNoViolations, netWorthViolations } from '../test/invariants.js'
import {
  baseValue,
  buildingValue,
  insertHoldings,
  valueOf,
  type TestHoldings,
} from '../test/netWorthFixtures.js'
import {
  backendPid,
  beginHeldTransaction,
  createDeferred,
  waitUntilBlockedBy,
} from '../test/rowLocks.js'
import { TEST_CLOCK_START } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { testGameCatalog } from '../test/testGameConfig.js'
import { insertTestHub } from '../test/tradeTripFixtures.js'
import { deletePlayerUnderStationLock } from './session.service.js'

/**
 * The net worth step of the world bootstrap (`recountStationNetWorths`, ADR-0012, section 6)
 * against Postgres: it counts every station from its stored rows, settling none, creates the rows
 * that are missing, replaces the stale ones, and loses nothing to a settle that runs at the same
 * time.
 */

const runDbTests = process.env.RUN_DB_TESTS === '1'
const valuation = netWorthValuationFromCatalog(testGameCatalog)

function recount(netWorthValuation: NetWorthValuation = valuation, batchSize = 2) {
  return recountStationNetWorths({
    recount: new DrizzleStationNetWorthRecount(db),
    netWorths: new DrizzleStationNetWorths(),
    netWorthValuation,
    batchSize,
  })
}

async function storedRows() {
  return db.select().from(stationNetWorth).orderBy(asc(stationNetWorth.stationId))
}

async function storedRowOf(stationId: string) {
  const [row] = await db
    .select()
    .from(stationNetWorth)
    .where(eq(stationNetWorth.stationId, stationId))
  return row
}

/**
 * Runs `work` while the cascade of a player's deletion reaches `station_net_worth` before
 * `stations`. PostgreSQL runs the cascades of one delete in the order of the names of their
 * triggers, which end with an object id, so the order differs from one database to another: in the
 * test database the cascade to `stations` comes first. The trigger is renamed for the time of
 * `work`, and gets its name back afterwards.
 *
 * @param work What to run under that order.
 */
async function withNetWorthCascadeFirst(work: () => Promise<void>): Promise<void> {
  const found = await db.execute<{ name: string }>(sql`
    select trigger.tgname as name
    from pg_trigger trigger
    join pg_constraint foreign_key on foreign_key.oid = trigger.tgconstraint
    where foreign_key.conname = 'station_net_worth_player_id_players_id_fk'
      and trigger.tgrelid = 'players'::regclass
      and trigger.tgtype & 8 = 8`)
  const name = found.rows[0]?.name
  if (name === undefined) {
    throw new Error('the delete cascade from players to station_net_worth has no trigger')
  }
  const first = 'RI_ConstraintTrigger_a_0'
  await db.execute(
    sql`alter trigger ${sql.identifier(name)} on players rename to ${sql.identifier(first)}`,
  )
  try {
    await work()
  } finally {
    await db.execute(
      sql`alter trigger ${sql.identifier(first)} on players rename to ${sql.identifier(name)}`,
    )
  }
}

/** A fixed data set with every kind of holding, and the rows that must not count. */
const RICH: TestHoldings = {
  name: 'Rich',
  wallet: 10_000_000,
  transit: 25_000,
  inventory: { metals: 40, water: 7 },
  buildings: [
    { type: 'storage', level: 3 },
    { type: 'fusion_reactor', level: 1 },
    // An upgrade to level 3, which adds a rig slot and so costs rig kits, and a construction: both
    // have paid the level they are reaching.
    { type: 'mining_docks', level: 2, job: 'upgrading' },
    { type: 'assembler', level: 0, job: 'constructing' },
  ],
  bought: [
    { phase: 'outbound', resourceId: 'water', quantity: 5 },
    { phase: 'outbound', resourceId: 'metals', quantity: 9, side: 'sale' },
    { phase: 'returning', resourceId: 'metals', quantity: 3 },
    { phase: 'completed', resourceId: 'metals', quantity: 1_000 },
  ],
}
const TWIN: TestHoldings = { name: 'Twin', wallet: 1_000, inventory: { metals: 1 } }
/** Created before the ledger: no accounts. */
const LEGACY: TestHoldings = { name: 'Legacy', inventory: { water: 1 } }
const EMPTY: TestHoldings = { name: 'Empty' }

describe.runIf(runDbTests)('net worth recount', () => {
  it('counts every station from its stored rows at the base values, in batches, and creates the missing rows', async () => {
    await clearTestDatabase()
    const hubId = await insertTestHub()
    const rich = await insertHoldings(RICH, hubId)
    const twin = await insertHoldings(TWIN, hubId)
    const legacy = await insertHoldings(LEGACY, hubId)
    const empty = await insertHoldings(EMPTY, hubId)

    const report = await recount()

    expect(report).toEqual({ counted: 4 })
    expect(await storedRowOf(rich.stationId)).toEqual({
      stationId: rich.stationId,
      playerId: rich.playerId,
      credits: 10_025_000,
      inventoryCredits: valueOf({ metals: 40, water: 7 }),
      // The completed trip's goods are in the inventory, and the sale line is not on a freighter.
      freighterCargoCredits: valueOf({ water: 5, metals: 3 }),
      buildingsCredits:
        buildingValue('storage', 3) +
        buildingValue('fusion_reactor', 1) +
        buildingValue('mining_docks', 3) +
        buildingValue('assembler', 1),
      netWorth:
        10_025_000 +
        valueOf({ metals: 40, water: 7 }) +
        valueOf({ water: 5, metals: 3 }) +
        buildingValue('storage', 3) +
        buildingValue('fusion_reactor', 1) +
        buildingValue('mining_docks', 3) +
        buildingValue('assembler', 1),
      updatedAt: TEST_CLOCK_START,
    })
    expect((await storedRowOf(twin.stationId))?.netWorth).toBe(1_000 + baseValue('metals'))
    expect((await storedRowOf(legacy.stationId))?.netWorth).toBe(baseValue('water'))
    expect((await storedRowOf(empty.stationId))?.netWorth).toBe(0)
    expectNoViolations(await netWorthViolations(valuation))
  })

  it('replaces a stale row, and changes nothing when run again', async () => {
    await clearTestDatabase()
    const hubId = await insertTestHub()
    const twin = await insertHoldings(TWIN, hubId)
    await insertHoldings(LEGACY, hubId)
    await insertHoldings(EMPTY, hubId)
    await recount()
    await db
      .update(stationNetWorth)
      .set({ netWorth: 7, credits: 7, inventoryCredits: 0 })
      .where(eq(stationNetWorth.stationId, twin.stationId))

    await recount()
    const afterTwice = await storedRows()
    await recount()

    expect((await storedRowOf(twin.stationId))?.netWorth).toBe(1_000 + baseValue('metals'))
    expect(await storedRows()).toEqual(afterTwice)
    expectNoViolations(await netWorthViolations(valuation))
  })

  it('counts at the values of the config it is given', async () => {
    await clearTestDatabase()
    const twin = await insertHoldings(TWIN, await insertTestHub())
    await recount()
    const doubled: NetWorthValuation = {
      ...valuation,
      resourceValues: new Map([...valuation.resourceValues, ['metals', 2 * baseValue('metals')]]),
    }

    await recount(doubled)

    expect(await storedRowOf(twin.stationId)).toMatchObject({
      inventoryCredits: 2 * baseValue('metals'),
      netWorth: 1_000 + 2 * baseValue('metals'),
    })
    expectNoViolations(await netWorthViolations(doubled))
  })

  it('waits for a settle that wrote a row, and counts what that settle committed', async () => {
    await clearTestDatabase()
    const twin = await insertHoldings(TWIN, await insertTestHub())
    await recount()
    // Stands for a settle that changed the station's rows and wrote its row, not committed yet.
    const settle = await beginHeldTransaction()
    await settle.query(
      `update station_inventory set amount = 5 where station_id = $1 and resource_key = 'metals'`,
      [twin.stationId],
    )
    await settle.query(
      'update station_net_worth set updated_at = updated_at where station_id = $1',
      [twin.stationId],
    )

    const running = recount()
    await waitUntilBlockedBy(settle.pid)
    await settle.commit()
    await running

    expect((await storedRowOf(twin.stationId))?.netWorth).toBe(1_000 + 5 * baseValue('metals'))
    expectNoViolations(await netWorthViolations(valuation))
  })

  it('holds a row against a settle that comes later, whose value then replaces the recount', async () => {
    await clearTestDatabase()
    const twin = await insertHoldings(TWIN, await insertTestHub())
    await recount()
    const port = new DrizzleStationNetWorthRecount(db)
    const locked = createDeferred<number>()
    const settleWaits = createDeferred()
    const running = recountStationNetWorths({
      recount: {
        run: (work) => port.run(work),
        lockNextBatch: async (tx, after, limit) => {
          const batch = await port.lockNextBatch(tx, after, limit)
          if (batch.stationIds.length > 0) {
            locked.resolve(await backendPid(tx))
            await settleWaits.promise
          }
          return batch
        },
        readHoldings: (tx, stationIds) => port.readHoldings(tx, stationIds),
      },
      netWorths: new DrizzleStationNetWorths(),
      netWorthValuation: valuation,
    })
    running.catch((error: unknown) => {
      locked.reject(error)
    })
    const recountPid = await locked.promise
    // Stands for a settle that changed the station's rows and now writes its row, last.
    const settle = await beginHeldTransaction()
    await settle.query(
      `update station_inventory set amount = 5 where station_id = $1 and resource_key = 'metals'`,
      [twin.stationId],
    )
    const settled = 1_000 + 5 * baseValue('metals')
    const writing = settle.query(
      `update station_net_worth set net_worth = $2, inventory_credits = $3 where station_id = $1`,
      [twin.stationId, settled, 5 * baseValue('metals')],
    )

    try {
      await waitUntilBlockedBy(recountPid)
    } finally {
      settleWaits.resolve()
    }
    await running
    // The recount read the station before the settle committed, and stored the older value.
    expect((await storedRowOf(twin.stationId))?.netWorth).toBe(1_000 + baseValue('metals'))
    await writing
    await settle.commit()

    expect((await storedRowOf(twin.stationId))?.netWorth).toBe(settled)
    expectNoViolations(await netWorthViolations(valuation))
  })

  it('lets the deletion of a player queue behind a batch, whatever the order of the cascades', async () => {
    await clearTestDatabase()
    const twin = await insertHoldings(TWIN, await insertTestHub())
    await recount()

    await withNetWorthCascadeFirst(async () => {
      const held = createDeferred<number>()
      const deletionWaits = createDeferred()
      // The statements of `lockNextBatch`, with the deletion started between the two locks.
      const batch = db.transaction(
        async (tx) => {
          await keyShareStationBatch(tx, null, 10)
          held.resolve(await backendPid(tx))
          await deletionWaits.promise
          return lockStationNetWorthRows(tx, [twin.stationId])
        },
        { isolationLevel: 'read committed' },
      )
      batch.catch((error: unknown) => {
        held.reject(error)
      })
      const batchPid = await held.promise
      const deleting = deletePlayerUnderStationLock(createStationPorts(db), twin.playerId)

      try {
        await waitUntilBlockedBy(batchPid)
      } finally {
        deletionWaits.resolve()
      }

      // Neither waits for the other in a cycle: the batch locks its row, and the deletion follows.
      expect(await batch).toEqual([twin.stationId])
      expect(await deleting).toBe(true)
    })

    expect(await db.select().from(players)).toEqual([])
    expect(await storedRows()).toEqual([])
    expect(await recount()).toEqual({ counted: 0 })
  })
})
