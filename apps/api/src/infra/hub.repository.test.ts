import { asc, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type {
  HubTradeRecord,
  StoredHubCommodity,
  StoredHubParameters,
} from '../application/ports/hub-repository.js'
import { db, pool } from '../db/client.js'
import { withHubLock } from '../db/row-locks.js'
import { accounts, hubCommodities, hubTrades } from '../db/schema.js'
import {
  backendPid,
  beginHeldTransaction,
  createDeferred,
  holdHubLock,
  waitUntilBlockedBy,
} from '../test/rowLocks.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { DrizzleHubRepository } from './hub.repository.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'
const repository = new DrizzleHubRepository()

const PARAMETERS: StoredHubParameters = {
  targetStock: 10_000,
  maxStock: 20_000,
  basePrice: 100,
  elasticity: 1,
  spread: 0.1,
  hubBuys: true,
}

/** The parameters a retune replaced: every value differs from `PARAMETERS`. */
const PREVIOUS_PARAMETERS: StoredHubParameters = {
  targetStock: 8_000,
  maxStock: 16_000,
  basePrice: 90,
  elasticity: 0.75,
  spread: 0.2,
  hubBuys: false,
}

function commodity(
  hubId: string,
  resourceId: string,
  overrides: Partial<StoredHubCommodity> = {},
): StoredHubCommodity {
  return { hubId, resourceId, stock: PARAMETERS.targetStock, parameters: PARAMETERS, ...overrides }
}

/** Creates a hub with the given commodities, as the bootstrap does. */
async function seedHub(hubId: string, resourceIds: readonly string[] = ['water']): Promise<void> {
  await db.transaction(async (tx) => {
    await repository.ensureHub(tx, hubId)
    for (const resourceId of resourceIds) {
      await repository.insertCommodity(tx, commodity(hubId, resourceId))
    }
  })
}

const T0 = new Date('2026-12-15T10:00:00.000Z')

describe.runIf(runDbTests)('DrizzleHubRepository', () => {
  it('creates a hub with one hub account, and finds both on a second call', async () => {
    await clearTestDatabase()

    const first = await db.transaction((tx) => repository.ensureHub(tx, 'ares_depot'))
    const second = await db.transaction((tx) => repository.ensureHub(tx, 'ares_depot'))

    expect([first, second]).toEqual([true, false])
    const hubAccounts = await db.select().from(accounts).where(eq(accounts.kind, 'hub'))
    expect(hubAccounts).toEqual([
      expect.objectContaining({ kind: 'hub', hubId: 'ares_depot', playerId: null, balance: 0 }),
    ])
  })

  it('stores commodities and reads them back by hub and for every hub, in a stable order', async () => {
    await clearTestDatabase()
    await seedHub('ares_depot', ['water', 'metals'])
    await seedHub('tranquility_relay', ['water'])

    const ares = await db.transaction((tx) => repository.listCommodities(tx, 'ares_depot'))
    const all = await db.transaction((tx) => repository.listCommodities(tx, null))

    expect(ares).toEqual([commodity('ares_depot', 'metals'), commodity('ares_depot', 'water')])
    expect(all).toEqual([...ares, commodity('tranquility_relay', 'water')])
  })

  it('updates the parameters without touching the stock, and the stock without touching the parameters', async () => {
    await clearTestDatabase()
    await seedHub('ares_depot')
    const retuned: StoredHubParameters = {
      targetStock: 5_000,
      maxStock: 6_000,
      basePrice: 90,
      elasticity: 0.25,
      spread: 0.15,
      hubBuys: false,
    }

    await db.transaction(async (tx) => {
      await repository.lockHub(tx, 'ares_depot')
      await repository.updateStock(tx, 'ares_depot', 'water', 12_345)
      await repository.updateParameters(tx, 'ares_depot', 'water', retuned)
    })

    expect(await db.transaction((tx) => repository.listCommodities(tx, 'ares_depot'))).toEqual([
      commodity('ares_depot', 'water', { stock: 12_345, parameters: retuned }),
    ])
  })

  it('appends history rows in the order given, the retune with its price before and the parameters it replaced', async () => {
    await clearTestDatabase()
    await seedHub('ares_depot', ['water', 'metals'])
    const records: HubTradeRecord[] = [
      {
        hubId: 'ares_depot',
        resourceId: 'water',
        kind: 'sale',
        quantity: 100,
        totalCredits: 9_500,
        stockAfter: 10_100,
        spotPriceBefore: null,
        spotPriceAfter: 99.0,
        previousParameters: null,
        occurredAt: T0,
      },
      {
        hubId: 'ares_depot',
        resourceId: 'metals',
        kind: 'retune',
        quantity: 0,
        totalCredits: 0,
        stockAfter: 10_000,
        spotPriceBefore: 100,
        spotPriceAfter: 120.5,
        previousParameters: PREVIOUS_PARAMETERS,
        occurredAt: T0,
      },
    ]

    await db.transaction((tx) => repository.appendTrades(tx, records))
    await db.transaction((tx) => repository.appendTrades(tx, []))

    const rows = await db.select().from(hubTrades).orderBy(asc(hubTrades.id))
    expect(rows).toEqual(
      records.map(({ previousParameters: previous, ...record }) => ({
        id: expect.any(Number) as number,
        ...record,
        previousTargetStock: previous?.targetStock ?? null,
        previousMaxStock: previous?.maxStock ?? null,
        previousBasePrice: previous?.basePrice ?? null,
        previousElasticity: previous?.elasticity ?? null,
        previousSpread: previous?.spread ?? null,
        previousHubBuys: previous?.hubBuys ?? null,
      })),
    )
    expect(rows.map((row) => row.id)).toEqual([1, 2])
  })

  describe('database checks', () => {
    async function expectRefused(statement: string, values: unknown[]): Promise<void> {
      await expect(pool.query(statement, values)).rejects.toMatchObject({ code: '23514' })
    }

    it('refuses a negative stock and parameters out of range', async () => {
      await clearTestDatabase()
      await seedHub('ares_depot')

      await expectRefused(`update hub_commodities set stock = -1`, [])
      await expectRefused(`update hub_commodities set spread = 2`, [])
      await expectRefused(`update hub_commodities set elasticity = 0`, [])
      await expectRefused(`update hub_commodities set max_stock = 0`, [])
    })

    it('refuses a retune row that moves units or credits, and a trade row of zero units', async () => {
      await clearTestDatabase()
      await seedHub('ares_depot')
      const previous = `previous_target_stock, previous_max_stock, previous_base_price, previous_elasticity, previous_spread, previous_hub_buys`
      const retune = `insert into hub_trades (hub_id, resource_id, kind, quantity, total_credits, stock_after, spot_price_before, spot_price_after, occurred_at, ${previous})
        values ('ares_depot', 'water', 'retune', $1, $2, 10000, $3, 100, now(), 10000, 20000, 100, 1, 0.1, true)`
      const trade = `insert into hub_trades (hub_id, resource_id, kind, quantity, total_credits, stock_after, spot_price_before, spot_price_after, occurred_at)
        values ('ares_depot', 'water', $1, $2, $3, 10000, $4, 100, now())`

      await expectRefused(retune, [1, 0, 100])
      await expectRefused(retune, [0, 5, 100])
      await expectRefused(retune, [0, 0, null])
      await expect(pool.query(retune, [0, 0, 100])).resolves.toBeDefined()
      await expectRefused(trade, ['sale', 0, 0, null])
      await expectRefused(trade, ['purchase', 1, 10, 100])
      await expect(pool.query(trade, ['purchase', 1, 10, null])).resolves.toBeDefined()
    })

    it('refuses a retune row without all the parameters it replaced, and a trade row with any', async () => {
      await clearTestDatabase()
      await seedHub('ares_depot')
      const insert = `insert into hub_trades (hub_id, resource_id, kind, quantity, total_credits, stock_after, spot_price_before, spot_price_after, occurred_at,
          previous_target_stock, previous_max_stock, previous_base_price, previous_elasticity, previous_spread, previous_hub_buys)
        values ('ares_depot', 'water', $1, $2, 0, 10000, $3, 100, now(), $4, 20000, 100, 1, 0.1, $5)`

      await expectRefused(insert, ['retune', 0, 100, null, true])
      await expectRefused(insert, ['retune', 0, 100, 10000, null])
      await expectRefused(insert, ['sale', 1, null, 10000, true])
      await expect(pool.query(insert, ['retune', 0, 100, 10000, true])).resolves.toBeDefined()
    })

    it('refuses a history row for a commodity the hub does not have', async () => {
      await clearTestDatabase()
      await seedHub('ares_depot')

      await expect(
        pool.query(
          `insert into hub_trades (hub_id, resource_id, kind, quantity, total_credits, stock_after, spot_price_after, occurred_at)
           values ('ares_depot', 'helium_3', 'sale', 1, 1, 1, 1, now())`,
        ),
      ).rejects.toMatchObject({ code: '23503' })
    })

    it('refuses a hub account without a hub, a hub on another kind, and a second hub account', async () => {
      await clearTestDatabase()
      await seedHub('ares_depot')

      await expectRefused(`insert into accounts (kind) values ('hub')`, [])
      await expectRefused(
        `insert into accounts (kind, hub_id) values ('treasury', 'ares_depot')`,
        [],
      )
      await expect(
        pool.query(`insert into accounts (kind, hub_id) values ('hub', 'ares_depot')`),
      ).rejects.toMatchObject({ code: '23505' })
    })
  })

  describe('withHubLock', () => {
    it('reports a hub that does not exist', async () => {
      await clearTestDatabase()

      expect(await db.transaction((tx) => withHubLock(tx, 'nowhere'))).toBe(false)
    })

    it('makes a second transaction on the hub wait for the first, then read what it wrote', async () => {
      await clearTestDatabase()
      await seedHub('ares_depot')

      const locked = createDeferred<number>()
      const release = createDeferred()
      const order: string[] = []
      const first = db.transaction(async (tx) => {
        await repository.lockHub(tx, 'ares_depot')
        await repository.updateStock(tx, 'ares_depot', 'water', 9_000)
        locked.resolve(await backendPid(tx))
        await release.promise
        order.push('first commits')
      })
      const firstPid = await locked.promise

      const second = db.transaction(async (tx) => {
        await repository.lockHub(tx, 'ares_depot')
        const [row] = await repository.listCommodities(tx, 'ares_depot')
        order.push(`second locked and read ${String(row?.stock)}`)
      })
      await waitUntilBlockedBy(firstPid)
      release.resolve()
      await Promise.all([first, second])

      expect(order).toEqual(['first commits', 'second locked and read 9000'])
    })

    it('lets transactions on two hubs run in parallel', async () => {
      await clearTestDatabase()
      await seedHub('ares_depot')
      await seedHub('tranquility_relay')

      const holder = await holdHubLock('ares_depot')
      try {
        const lockedOther = await db.transaction(async (tx) => {
          await tx.execute(sql`set local lock_timeout = '1s'`)
          const locked = await repository.lockHub(tx, 'tranquility_relay')
          await repository.updateStock(tx, 'tranquility_relay', 'water', 1)
          return locked
        })
        expect(lockedOther).toBe(true)
      } finally {
        await holder.commit()
      }
    })

    it('does not make an insert that references the locked hub wait', async () => {
      await clearTestDatabase()
      await seedHub('ares_depot')

      const holder = await holdHubLock('ares_depot')
      const inserter = await beginHeldTransaction()
      try {
        await inserter.query(`set local lock_timeout = '1s'`)
        await inserter.query(
          `insert into hub_commodities (hub_id, resource_id, stock, target_stock, max_stock, base_price, elasticity, spread, hub_buys)
           values ('ares_depot', 'metals', 10, 10, 20, 100, 1, 0.1, true)`,
        )
        await inserter.query(
          `insert into hub_trades (hub_id, resource_id, kind, quantity, total_credits, stock_after, spot_price_after, occurred_at)
           values ('ares_depot', 'water', 'sale', 1, 95, 10001, 99.99, now())`,
        )
      } finally {
        await inserter.commit()
        await holder.commit()
      }

      const resources = await db
        .select({ resourceId: hubCommodities.resourceId })
        .from(hubCommodities)
        .orderBy(asc(hubCommodities.resourceId))
      expect(resources).toEqual([{ resourceId: 'metals' }, { resourceId: 'water' }])
    })
  })
})
