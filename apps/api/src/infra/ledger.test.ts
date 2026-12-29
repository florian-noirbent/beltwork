import {
  LEDGER_ENTRY_KIND_VALUES,
  LEDGER_ENTRY_TAG_VALUES,
  WALLET_ACCOUNTS,
} from '@beltwork/contracts'
import {
  ACCOUNT_KINDS,
  DomainError,
  LEDGER_ENTRY_KINDS,
  LEDGER_ENTRY_TAGS,
  PLAYER_ACCOUNT_KINDS,
  type LedgerMovement,
} from '@beltwork/domain'
import { asc, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db, pool, type Tx } from '../db/client.js'
import { accountKindEnum, accounts, ledgerEntries, ledgerEntryKindEnum } from '../db/schema.js'
import { lockLedgerAccountRows } from '../db/row-locks.js'
import { insertDeliveryContracts } from '../test/deliveryTripFixtures.js'
import { insertPlayer, insertSystemAccount } from '../test/ledgerFixtures.js'
import { backendPid, createDeferred, waitUntilBlockedBy } from '../test/rowLocks.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { DrizzleLedger } from './ledger.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'
const ledger = new DrizzleLedger()
const AT = new Date('2026-12-15T10:00:00.000Z')

describe('ledger kinds', () => {
  it('are the same in the domain, the database enums and the contracts', () => {
    expect(accountKindEnum.enumValues).toEqual([...ACCOUNT_KINDS])
    expect(ledgerEntryKindEnum.enumValues).toEqual([...LEDGER_ENTRY_KINDS])
    expect([...LEDGER_ENTRY_KIND_VALUES]).toEqual([...LEDGER_ENTRY_KINDS])
    expect([...LEDGER_ENTRY_TAG_VALUES]).toEqual([...LEDGER_ENTRY_TAGS])
    expect([...WALLET_ACCOUNTS]).toEqual([...PLAYER_ACCOUNT_KINDS])
  })
})

/** The treasury that `clearTestDatabase` creates. */
async function treasuryId(): Promise<string> {
  const id = await db.transaction((tx) => ledger.findTreasuryAccountId(tx))
  if (!id) {
    throw new Error('no treasury')
  }
  return id
}

async function balanceOf(accountId: string): Promise<number> {
  const [row] = await db
    .select({ balance: accounts.balance })
    .from(accounts)
    .where(eq(accounts.id, accountId))
  return row?.balance ?? Number.NaN
}

function post(movements: LedgerMovement[], tx?: Tx) {
  const transaction = { effectiveAt: AT, movements }
  return tx ? ledger.post(tx, transaction) : db.transaction((t) => ledger.post(t, transaction))
}

describe.runIf(runDbTests)('DrizzleLedger', () => {
  it('opens a wallet and a transit account at zero, once per player', async () => {
    await clearTestDatabase()
    const playerId = await insertPlayer()

    const opened = await db.transaction((tx) => ledger.openPlayerAccounts(tx, playerId))
    const again = await db.transaction((tx) => ledger.openPlayerAccounts(tx, playerId))

    expect(opened.wallet.balance).toBe(0)
    expect(opened.transit.balance).toBe(0)
    expect(again).toEqual(opened)
    expect(await db.transaction((tx) => ledger.findPlayerAccounts(tx, playerId))).toEqual(opened)
    expect(
      await db.transaction((tx) =>
        ledger.findPlayerAccounts(tx, 'ffffffff-ffff-4fff-8fff-ffffffffffff'),
      ),
    ).toBeNull()
  })

  it('finds the account of a hub, and none for a hub without one', async () => {
    await clearTestDatabase()
    const accountId = await insertSystemAccount('hub')
    const [row] = await db
      .select({ hubId: accounts.hubId })
      .from(accounts)
      .where(eq(accounts.id, accountId))

    expect(await db.transaction((tx) => ledger.findHubAccountId(tx, row?.hubId ?? ''))).toBe(
      accountId,
    )
    expect(await db.transaction((tx) => ledger.findHubAccountId(tx, 'no_such_hub'))).toBeNull()
  })

  it('finds the contract account of the issuer of each contract, and none for an unknown contract', async () => {
    await clearTestDatabase()
    const contracts = await insertDeliveryContracts()
    const issuers = await db
      .select({ id: accounts.id, hubId: accounts.hubId })
      .from(accounts)
      .where(eq(accounts.kind, 'contract'))
    const accountOf = (hubId: string) => issuers.find((row) => row.hubId === hubId)?.id

    const found = await db.transaction((tx) =>
      ledger.findContractAccountIds(tx, [
        contracts.marsContractId,
        contracts.moonContractId,
        '00000000-0000-4000-8000-0000000000ff',
      ]),
    )

    expect(found).toEqual(
      new Map([
        [contracts.marsContractId, accountOf('ares_depot')],
        [contracts.moonContractId, accountOf('tranquility_relay')],
      ]),
    )
    expect(await db.transaction((tx) => ledger.findContractAccountIds(tx, []))).toEqual(new Map())
  })

  it('posts two entries per movement, sharing a transaction id, and updates both balances', async () => {
    await clearTestDatabase()
    const playerId = await insertPlayer()
    const { wallet } = await db.transaction((tx) => ledger.openPlayerAccounts(tx, playerId))
    const treasury = await treasuryId()

    const posted = await post([
      { kind: 'starting_grant', fromAccountId: treasury, toAccountId: wallet.id, amount: 700 },
    ])

    expect(await balanceOf(wallet.id)).toBe(700)
    expect(await balanceOf(treasury)).toBe(-700)
    const rows = await db.select().from(ledgerEntries).orderBy(asc(ledgerEntries.id))
    expect(rows).toEqual([
      expect.objectContaining({
        transactionId: posted.transactionId,
        accountId: treasury,
        kind: 'starting_grant',
        amount: -700,
        effectiveAt: AT,
      }),
      expect.objectContaining({
        transactionId: posted.transactionId,
        accountId: wallet.id,
        kind: 'starting_grant',
        amount: 700,
        effectiveAt: AT,
      }),
    ])
  })

  it('leaves the balance of an account whose postings cancel out unchanged', async () => {
    await clearTestDatabase()
    const playerId = await insertPlayer()
    const { transit } = await db.transaction((tx) => ledger.openPlayerAccounts(tx, playerId))
    const hub = await insertSystemAccount('hub')

    await post([
      { kind: 'hub_sale', fromAccountId: hub, toAccountId: transit.id, amount: 90 },
      { kind: 'hub_purchase', fromAccountId: transit.id, toAccountId: hub, amount: 90 },
    ])

    expect(await balanceOf(transit.id)).toBe(0)
    expect(await balanceOf(hub)).toBe(0)
    expect(await db.$count(ledgerEntries)).toBe(4)
  })

  it('refuses a movement its kind does not allow, and writes nothing', async () => {
    await clearTestDatabase()
    const playerId = await insertPlayer()
    const { wallet } = await db.transaction((tx) => ledger.openPlayerAccounts(tx, playerId))
    const hub = await insertSystemAccount('hub')

    await expect(
      post([{ kind: 'starting_grant', fromAccountId: hub, toAccountId: wallet.id, amount: 5 }]),
    ).rejects.toThrow(DomainError)
    await expect(
      post([
        {
          kind: 'starting_grant',
          fromAccountId: await treasuryId(),
          toAccountId: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
          amount: 5,
        },
      ]),
    ).rejects.toMatchObject({ code: 'invalid_ledger_transaction' })
    expect(await db.$count(ledgerEntries)).toBe(0)
    expect(await balanceOf(hub)).toBe(0)
  })

  it('refuses, through the database check, a wallet that would go below zero', async () => {
    await clearTestDatabase()
    const playerId = await insertPlayer()
    const { wallet } = await db.transaction((tx) => ledger.openPlayerAccounts(tx, playerId))
    const hub = await insertSystemAccount('hub')

    await expect(
      post([{ kind: 'hub_purchase', fromAccountId: wallet.id, toAccountId: hub, amount: 1 }]),
    ).rejects.toMatchObject({ cause: { constraint: 'accounts_balance_non_negative_chk' } })
    expect(await balanceOf(wallet.id)).toBe(0)
    expect(await db.$count(ledgerEntries)).toBe(0)
  })

  it('keeps balances exact up to the largest safe integer, and refuses one above it', async () => {
    await clearTestDatabase()
    const largest = Number.MAX_SAFE_INTEGER
    const playerId = await insertPlayer()
    const { transit } = await db.transaction((tx) => ledger.openPlayerAccounts(tx, playerId))
    const hub = await insertSystemAccount('hub')
    const sale = (amount: number): LedgerMovement => ({
      kind: 'hub_sale',
      fromAccountId: hub,
      toAccountId: transit.id,
      amount,
    })

    // The running sum of the transit postings passes the largest safe integer; the net is 4.
    await post([
      sale(largest),
      sale(3),
      sale(1),
      { kind: 'hub_purchase', fromAccountId: transit.id, toAccountId: hub, amount: largest },
    ])
    const sums = await pool.query<{ balance: string; entries: string }>(
      `select a.balance::text, sum(e.amount)::text as entries
         from accounts a join ledger_entries e on e.account_id = a.id
         where a.id = $1 group by a.id`,
      [transit.id],
    )
    expect(sums.rows).toEqual([{ balance: '4', entries: '4' }])

    await post([sale(largest - 4)])
    expect(await balanceOf(transit.id)).toBe(largest)
    expect(await balanceOf(hub)).toBe(-largest)

    await expect(post([sale(1)])).rejects.toMatchObject({
      cause: { constraint: 'accounts_balance_safe_integer_chk' },
    })
    expect(await balanceOf(transit.id)).toBe(largest)
  })

  it('has a database trigger that refuses an unbalanced transaction at commit', async () => {
    await clearTestDatabase()
    const treasury = await treasuryId()
    const client = await pool.connect()
    try {
      await client.query('begin')
      await client.query(
        `insert into ledger_entries (transaction_id, account_id, kind, amount, effective_at)
         values (gen_random_uuid(), $1, 'starting_grant', -5, now())`,
        [treasury],
      )
      await expect(client.query('commit')).rejects.toMatchObject({
        code: '23514',
        constraint: 'ledger_entries_balanced_transaction',
      })
    } finally {
      client.release()
    }
    expect(await db.$count(ledgerEntries)).toBe(0)
  })

  it('accepts a balanced transaction inserted in any order, and keeps entries append-only', async () => {
    await clearTestDatabase()
    const treasury = await treasuryId()
    const hub = await insertSystemAccount('hub')
    await pool.query(
      `insert into ledger_entries (transaction_id, account_id, kind, amount, effective_at)
       values ('00000000-0000-4000-8000-000000000001', $1, 'starting_grant', 5, now()),
              ('00000000-0000-4000-8000-000000000001', $2, 'starting_grant', -5, now())`,
      [treasury, hub],
    )
    expect(await db.$count(ledgerEntries)).toBe(2)

    await expect(pool.query('update ledger_entries set amount = 6')).rejects.toMatchObject({
      code: '23001',
    })
    await expect(pool.query('delete from ledger_entries')).rejects.toMatchObject({
      code: '23001',
    })
    expect(await db.$count(ledgerEntries)).toBe(2)
  })

  it('keeps the accounts and entries of a deleted player, without an owner', async () => {
    await clearTestDatabase()
    const playerId = await insertPlayer()
    const { wallet } = await db.transaction((tx) => ledger.openPlayerAccounts(tx, playerId))
    await post([
      {
        kind: 'starting_grant',
        fromAccountId: await treasuryId(),
        toAccountId: wallet.id,
        amount: 30,
      },
    ])

    await pool.query('delete from players where id = $1', [playerId])

    const [row] = await db.select().from(accounts).where(eq(accounts.id, wallet.id))
    expect(row).toMatchObject({ kind: 'wallet', playerId: null, balance: 30 })
    expect(await db.$count(ledgerEntries)).toBe(2)
    const report = await db.transaction((tx) =>
      ledger.moneySupplyReport(tx, { from: null, to: new Date(AT.getTime() + 1) }),
    )
    expect(report.closingMoneySupply).toBe(30)
  })

  it("lists a player's entries newest first, by effective time then id, after a cursor", async () => {
    await clearTestDatabase()
    const playerId = await insertPlayer()
    const otherPlayerId = await insertPlayer()
    const mine = await db.transaction((tx) => ledger.openPlayerAccounts(tx, playerId))
    const theirs = await db.transaction((tx) => ledger.openPlayerAccounts(tx, otherPlayerId))
    const treasury = await treasuryId()
    const hub = await insertSystemAccount('hub')
    const grant = (to: string, amount: number, effectiveAt: Date) =>
      db.transaction((tx) =>
        ledger.post(tx, {
          effectiveAt,
          movements: [{ kind: 'starting_grant', fromAccountId: treasury, toAccountId: to, amount }],
        }),
      )
    await grant(mine.wallet.id, 1, new Date(AT.getTime() + 2_000))
    await grant(mine.wallet.id, 2, AT)
    await grant(theirs.wallet.id, 3, AT)
    await db.transaction((tx) =>
      ledger.post(tx, {
        effectiveAt: AT,
        movements: [
          { kind: 'hub_sale', fromAccountId: hub, toAccountId: mine.transit.id, amount: 4 },
        ],
      }),
    )

    const all = await db.transaction((tx) =>
      ledger.listPlayerEntries(tx, mine, { after: null, limit: 10 }),
    )
    expect(all.map((entry) => [entry.account, entry.kind, entry.amount])).toEqual([
      ['wallet', 'starting_grant', 1],
      ['transit', 'hub_sale', 4],
      ['wallet', 'starting_grant', 2],
    ])
    const [first, second] = all
    const afterFirst = await db.transaction((tx) =>
      ledger.listPlayerEntries(tx, mine, {
        after: { effectiveAt: first.effectiveAt, id: first.id },
        limit: 1,
      }),
    )
    expect(afterFirst).toEqual([second])
  })

  it('reports the money supply at both ends of an interval and the credits of each kind in it', async () => {
    await clearTestDatabase()
    const playerId = await insertPlayer()
    const { wallet, transit } = await db.transaction((tx) =>
      ledger.openPlayerAccounts(tx, playerId),
    )
    const treasury = await treasuryId()
    const hub = await insertSystemAccount('hub')
    const at = (seconds: number) => new Date(AT.getTime() + seconds * 1_000)
    const postAt = (seconds: number, movements: LedgerMovement[]) =>
      db.transaction((tx) => ledger.post(tx, { effectiveAt: at(seconds), movements }))

    await postAt(0, [
      { kind: 'starting_grant', fromAccountId: treasury, toAccountId: wallet.id, amount: 100 },
    ])
    await postAt(10, [
      { kind: 'hub_sale', fromAccountId: hub, toAccountId: transit.id, amount: 50 },
      { kind: 'commission', fromAccountId: transit.id, toAccountId: hub, amount: 5 },
    ])
    await postAt(20, [
      { kind: 'transit_release', fromAccountId: transit.id, toAccountId: wallet.id, amount: 45 },
    ])
    await postAt(30, [
      { kind: 'hub_purchase', fromAccountId: wallet.id, toAccountId: hub, amount: 60 },
    ])

    const report = await db.transaction((tx) =>
      ledger.moneySupplyReport(tx, { from: at(5), to: at(30) }),
    )

    expect(report).toEqual({
      openingMoneySupply: 100,
      closingMoneySupply: 145,
      totals: [
        { kind: 'starting_grant', credits: 0 },
        { kind: 'shop_grant', credits: 0 },
        { kind: 'daily_gift', credits: 0 },
        { kind: 'hub_sale', credits: 50 },
        { kind: 'contract_reward', credits: 0 },
        { kind: 'hub_purchase', credits: 0 },
        { kind: 'commission', credits: 5 },
        { kind: 'transit_release', credits: 45 },
      ],
    })
    const whole = await db.transaction((tx) =>
      ledger.moneySupplyReport(tx, { from: null, to: at(31) }),
    )
    expect(whole.openingMoneySupply).toBe(0)
    expect(whole.closingMoneySupply).toBe(85)
    expect((await balanceOf(wallet.id)) + (await balanceOf(transit.id))).toBe(85)
  })

  describe('concurrency', () => {
    it('locks the accounts of a transaction in ascending id, so two posts to the same system accounts wait instead of deadlocking', async () => {
      await clearTestDatabase()
      const contracts = [
        await insertSystemAccount('contract'),
        await insertSystemAccount('contract'),
      ].sort()
      const [low, high] = contracts as [string, string]
      const players = [await insertPlayer(), await insertPlayer()]
      const [first, second] = await Promise.all(
        players.map((playerId) => db.transaction((tx) => ledger.openPlayerAccounts(tx, playerId))),
      )
      const delivery = (transitId: string, order: [string, string]): LedgerMovement[] =>
        order.map((contract) => ({
          kind: 'contract_reward',
          fromAccountId: contract,
          toAccountId: transitId,
          amount: 10,
        }))

      // The first transaction posts with the high account listed first, and stays open.
      const posted = createDeferred<number>()
      const release = createDeferred()
      const holder = db.transaction(async (tx) => {
        await ledger.post(tx, {
          effectiveAt: AT,
          movements: delivery(first.transit.id, [high, low]),
        })
        posted.resolve(await backendPid(tx))
        await release.promise
      })
      holder.catch((error: unknown) => posted.reject(error))
      const holderPid = await posted.promise

      // It must wait for the low account, the first in ascending order, and hold no lock on the
      // high one meanwhile.
      const waiter = post(delivery(second.transit.id, [low, high]))
      const [waiterPid] = await waitUntilBlockedBy(holderPid)
      const tupleLocks = await pool.query<{ page: number; tuple: number }>(
        `select page, tuple from pg_locks where pid = $1 and locktype = 'tuple'`,
        [waiterPid],
      )
      const lowRow = await pool.query<{ ctid: string }>(
        `select ctid::text from accounts where id = $1`,
        [low],
      )
      expect(tupleLocks.rows.map((lock) => `(${lock.page},${lock.tuple})`)).toEqual([
        lowRow.rows[0]?.ctid,
      ])

      release.resolve()
      await holder
      await waiter
      expect(await balanceOf(low)).toBe(-20)
      expect(await balanceOf(high)).toBe(-20)
    })

    it('runs many concurrent posts to the same system accounts in opposite orders without a deadlock', async () => {
      await clearTestDatabase()
      const hubA = await insertSystemAccount('hub')
      const hubB = await insertSystemAccount('hub')
      const playerIds = await Promise.all(Array.from({ length: 8 }, () => insertPlayer()))
      const transits = await Promise.all(
        playerIds.map((playerId) =>
          db.transaction((tx) => ledger.openPlayerAccounts(tx, playerId)),
        ),
      )
      // Open the connections first, so the posts start together.
      const clients = await Promise.all(transits.map(() => pool.connect()))
      clients.forEach((client) => client.release())

      await Promise.all(
        transits.map(({ transit }, index) => {
          const hubs = index % 2 === 0 ? [hubA, hubB] : [hubB, hubA]
          return post(
            hubs.map((hub) => ({
              kind: 'hub_sale',
              fromAccountId: hub,
              toAccountId: transit.id,
              amount: 3,
            })),
          )
        }),
      )

      expect(await balanceOf(hubA)).toBe(-24)
      expect(await balanceOf(hubB)).toBe(-24)
    })
  })

  it('lockLedgerAccountRows leaves out an id with no row', async () => {
    await clearTestDatabase()
    const treasury = await treasuryId()
    const rows = await db.transaction((tx) =>
      lockLedgerAccountRows(tx, ['ffffffff-ffff-4fff-8fff-ffffffffffff', treasury]),
    )
    expect(rows).toEqual([{ id: treasury, kind: 'treasury', playerId: null, balance: 0 }])
  })
})
