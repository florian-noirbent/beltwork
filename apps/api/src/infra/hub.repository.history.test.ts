import { drizzle } from 'drizzle-orm/node-postgres'
import { describe, expect, it } from 'vitest'
import type { HubPriceStep } from '../application/ports/hub-price-history.js'
import type {
  HubTradeKind,
  HubTradeRecord,
  StoredHubParameters,
} from '../application/ports/hub-repository.js'
import { db, pool } from '../db/client.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { DrizzleHubRepository } from './hub.repository.js'

/**
 * The reads of the hub history (`HubPriceHistory`) on the real database: the opening price and the
 * rows of a range, the market windows, and the index that serves them.
 */

const runDbTests = process.env.RUN_DB_TESTS === '1'
const repository = new DrizzleHubRepository()
const HUB_ID = 'ares_depot'
const HISTORY_INDEX = 'hub_trades_hub_resource_occurred_idx'
const RETUNE_INDEX = 'hub_trades_hub_resource_retune_idx'

const PARAMETERS: StoredHubParameters = {
  targetStock: 10_000,
  maxStock: 20_000,
  basePrice: 100,
  elasticity: 1,
  spread: 0.1,
  hubBuys: true,
}

/** The parameters the retunes below replaced: the seed of a retuned commodity had base price 80. */
const SEED_PARAMETERS: StoredHubParameters = { ...PARAMETERS, basePrice: 80 }

const at = (iso: string) => new Date(`2026-12-16T${iso}:00.000Z`)

/** Creates the hub with the given commodities at target stock, as the bootstrap does. */
async function seedHub(resourceIds: readonly string[]): Promise<void> {
  await db.transaction(async (tx) => {
    await repository.ensureHub(tx, HUB_ID)
    for (const resourceId of resourceIds) {
      await repository.insertCommodity(tx, {
        hubId: HUB_ID,
        resourceId,
        stock: PARAMETERS.targetStock,
        parameters: PARAMETERS,
      })
    }
  })
}

/** A history row: a trade of `quantity` units, or a retune from `SEED_PARAMETERS`. */
function row(
  resourceId: string,
  kind: HubTradeKind,
  occurredAt: Date,
  spotPriceAfter: number,
  quantity = 100,
): HubTradeRecord {
  const retune = kind === 'retune'
  return {
    hubId: HUB_ID,
    resourceId,
    kind,
    quantity: retune ? 0 : quantity,
    totalCredits: retune ? 0 : quantity * 90,
    stockAfter: 10_000,
    spotPriceBefore: retune ? 95 : null,
    spotPriceAfter,
    previousParameters: retune ? SEED_PARAMETERS : null,
    occurredAt,
  }
}

async function append(records: readonly HubTradeRecord[]): Promise<void> {
  await db.transaction((tx) => repository.appendTrades(tx, records))
}

function readSteps(resourceId: string, from: Date, to: Date) {
  return db.transaction((tx) => repository.readPriceSteps(tx, HUB_ID, resourceId, from, to))
}

function step(kind: HubTradeKind, occurredAt: Date, spotPriceAfter: number): HubPriceStep {
  return {
    kind,
    occurredAt,
    spotPriceBefore: kind === 'retune' ? 95 : null,
    spotPriceAfter,
  }
}

describe.runIf(runDbTests)('DrizzleHubRepository history reads', () => {
  it('opens a commodity without history at its seed price, the stored base price', async () => {
    await clearTestDatabase()
    await seedHub(['water'])

    expect(await readSteps('water', at('10:00'), at('12:00'))).toEqual({
      openingSpotPrice: 100,
      steps: [],
    })
  })

  it('opens at the base price the first retune replaced when the retunes come after the start', async () => {
    await clearTestDatabase()
    await seedHub(['water'])
    await append([
      row('water', 'retune', at('11:00'), 110),
      row('water', 'retune', at('11:30'), 120),
    ])

    const history = await readSteps('water', at('10:00'), at('12:00'))

    expect(history?.openingSpotPrice).toBe(SEED_PARAMETERS.basePrice)
    expect(history?.steps.map((entry) => entry.spotPriceAfter)).toEqual([110, 120])
  })

  it('opens at the price of the last row at or before the start, and lists the rows after it up to the end', async () => {
    await clearTestDatabase()
    await seedHub(['water', 'metals'])
    await append([
      row('water', 'sale', at('08:00'), 97),
      row('water', 'purchase', at('10:00'), 98),
      row('metals', 'sale', at('10:30'), 50),
      row('water', 'sale', at('10:30'), 96),
      row('water', 'retune', at('11:00'), 105),
      row('water', 'sale', at('11:00'), 103),
      row('water', 'purchase', at('12:00'), 104),
      row('water', 'sale', at('12:30'), 99),
    ])

    expect(await readSteps('water', at('10:00'), at('12:00'))).toEqual({
      openingSpotPrice: 98,
      steps: [
        step('sale', at('10:30'), 96),
        step('retune', at('11:00'), 105),
        step('sale', at('11:00'), 103),
        step('purchase', at('12:00'), 104),
      ],
    })
  })

  it('orders the rows of one instant by commit order, and answers null for a commodity that is not stored', async () => {
    await clearTestDatabase()
    await seedHub(['water'])
    await append([row('water', 'sale', at('11:00'), 91)])
    await append([row('water', 'sale', at('11:00'), 92)])

    const history = await readSteps('water', at('10:00'), at('12:00'))

    expect(history?.steps.map((entry) => entry.spotPriceAfter)).toEqual([91, 92])
    expect(await readSteps('helium_3', at('10:00'), at('12:00'))).toBeNull()
  })

  it("stores a row written with an earlier clock time at the time of the commodity's last row, so the history ends at the last price committed", async () => {
    await clearTestDatabase()
    await seedHub(['water', 'metals'])
    await append([row('water', 'sale', at('11:00'), 91)])
    // A commit that read the clock first and took the hub lock second.
    await append([row('water', 'sale', at('10:59'), 93), row('metals', 'sale', at('10:59'), 50)])

    const water = await readSteps('water', at('10:00'), at('12:00'))
    const metals = await readSteps('metals', at('10:00'), at('12:00'))
    const windows = await db.transaction((tx) =>
      repository.readMarketWindows(tx, at('11:00'), at('12:00')),
    )

    expect(water?.steps).toEqual([step('sale', at('11:00'), 91), step('sale', at('11:00'), 93)])
    // The clock time stands for a commodity whose last row is not later.
    expect(metals?.steps).toEqual([step('sale', at('10:59'), 50)])
    expect(windows.find((window) => window.resourceId === 'water')?.openingSpotPrice).toBe(93)
  })

  it('reads the opening price and the traded units of every stored commodity in a window', async () => {
    await clearTestDatabase()
    await seedHub(['water', 'metals', 'helium_3'])
    await append([
      row('water', 'sale', at('09:00'), 97, 1_000),
      row('water', 'purchase', at('10:00'), 98, 200),
      row('water', 'sale', at('10:30'), 96, 300),
      row('water', 'retune', at('11:00'), 105),
      row('water', 'purchase', at('12:00'), 104, 40),
      row('water', 'sale', at('12:01'), 90, 5_000),
      row('metals', 'retune', at('11:00'), 120),
    ])

    const windows = await db.transaction((tx) =>
      repository.readMarketWindows(tx, at('10:00'), at('12:00')),
    )

    expect(
      [...windows].sort((left, right) => left.resourceId.localeCompare(right.resourceId)),
    ).toEqual([
      { hubId: HUB_ID, resourceId: 'helium_3', openingSpotPrice: 100, tradedUnits: 0 },
      { hubId: HUB_ID, resourceId: 'metals', openingSpotPrice: 80, tradedUnits: 0 },
      { hubId: HUB_ID, resourceId: 'water', openingSpotPrice: 98, tradedUnits: 340 },
    ])
  })

  it('serves every history read from the history index, and the first retune from the retune index', async () => {
    await clearTestDatabase()
    await seedHub(['water', 'metals'])
    await append(
      Array.from({ length: 50 }, (_, index) =>
        row(
          index % 2 === 0 ? 'water' : 'metals',
          'sale',
          new Date(at('00:00').getTime() + index * 60_000),
          90,
        ),
      ),
    )
    const statements: { sql: string; params: unknown[] }[] = []
    const recording = drizzle({
      client: pool,
      logger: { logQuery: (sql, params) => statements.push({ sql, params }) },
    })

    await recording.transaction(async (tx) => {
      await repository.readPriceSteps(tx, HUB_ID, 'water', at('00:10'), at('00:40'))
      await repository.readMarketWindows(tx, at('00:10'), at('00:40'))
    })

    const reads = statements.filter(({ sql }) => sql.includes('"hub_trades"'))
    expect(reads).toHaveLength(3)
    // The opening price of the history and of the windows looks up the first retune.
    expect(reads.filter(({ sql }) => sql.includes(`= 'retune'`))).toHaveLength(2)
    const client = await pool.connect()
    try {
      await client.query('begin')
      // With sequential scans priced out, the plan shows whether an index can serve the query.
      await client.query('set local enable_seqscan = off')
      // The opening price, the rows of the range, and the windows, which read the history twice
      // per commodity: its opening price and its traded units.
      const historyScans = [1, 1, 2]
      for (const [index, { sql, params }] of reads.entries()) {
        const plan = await client.query<{ 'QUERY PLAN': string }>(`explain ${sql}`, params)
        const text = plan.rows.map((line) => line['QUERY PLAN']).join('\n')
        expect(text.split(`using ${HISTORY_INDEX}`)).toHaveLength(historyScans[index] + 1)
        if (sql.includes(`= 'retune'`)) {
          expect(text).toContain(RETUNE_INDEX)
        }
        expect(text).not.toMatch(/Seq Scan on hub_trades/)
        // The index gives the order and bounds the time: no read sorts, and none filters the time
        // after reading every row of the commodity.
        expect(text).not.toMatch(/Sort/)
        expect(text).not.toMatch(/Filter:.*occurred_at/)
      }
    } finally {
      await client.query('rollback')
      client.release()
    }
  })
})
