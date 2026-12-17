import type { NetWorthValuation } from '@beltwork/domain'
import { asc, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import {
  netWorthValuationFromCatalog,
  recountStationNetWorths,
} from '../application/leaderboard/station-net-worth.js'
import { db } from '../db/client.js'
import { stationNetWorth } from '../db/schema.js'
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
import { beginHeldTransaction, waitUntilBlockedBy } from '../test/rowLocks.js'
import { TEST_CLOCK_START } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { testGameCatalog } from '../test/testGameConfig.js'
import { insertTestHub } from '../test/tradeTripFixtures.js'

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
})
