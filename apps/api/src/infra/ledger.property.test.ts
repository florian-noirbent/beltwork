import { ledgerEntryTag, type LedgerMovement } from '@beltwork/domain'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { db, pool } from '../db/client.js'
import { insertPlayer, insertSystemAccount } from '../test/ledgerFixtures.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { DrizzleLedger } from './ledger.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'
const ledger = new DrizzleLedger()
const START_MS = Date.parse('2026-12-15T00:00:00.000Z')

/** The accounts of one run: two players, two hubs, two contract accounts and the treasury. */
type World = {
  players: Array<{ wallet: string; transit: string }>
  hubs: string[]
  contracts: string[]
  treasury: string
}

/**
 * One random post: a kind, the player whose accounts it touches, which system account it uses, how
 * many credits and when. A movement that would take more than an account holds is posted anyway:
 * the database refuses it and the transaction leaves no trace.
 */
type Step = {
  kind:
    | 'starting_grant'
    | 'hub_sale'
    | 'contract_reward'
    | 'hub_purchase_wallet'
    | 'hub_purchase_transit'
    | 'commission'
    | 'transit_release'
  player: number
  system: number
  amount: number
  /** Seconds after the start; out of order on purpose, as a release is dated at its arrival. */
  atSeconds: number
}

const stepArbitrary: fc.Arbitrary<Step> = fc.record({
  kind: fc.constantFrom(
    'starting_grant',
    'hub_sale',
    'contract_reward',
    'hub_purchase_wallet',
    'hub_purchase_transit',
    'commission',
    'transit_release',
  ),
  player: fc.integer({ min: 0, max: 1 }),
  system: fc.integer({ min: 0, max: 1 }),
  amount: fc.integer({ min: 1, max: 500 }),
  atSeconds: fc.integer({ min: 0, max: 3_600 }),
})

function movementOf(world: World, step: Step): LedgerMovement {
  const player = world.players[step.player]
  const hub = world.hubs[step.system]
  const contract = world.contracts[step.system]
  const { amount } = step
  switch (step.kind) {
    case 'starting_grant':
      return {
        kind: 'starting_grant',
        fromAccountId: world.treasury,
        toAccountId: player.wallet,
        amount,
      }
    case 'hub_sale':
      return { kind: 'hub_sale', fromAccountId: hub, toAccountId: player.transit, amount }
    case 'contract_reward':
      return {
        kind: 'contract_reward',
        fromAccountId: contract,
        toAccountId: player.transit,
        amount,
      }
    case 'hub_purchase_wallet':
      return { kind: 'hub_purchase', fromAccountId: player.wallet, toAccountId: hub, amount }
    case 'hub_purchase_transit':
      return { kind: 'hub_purchase', fromAccountId: player.transit, toAccountId: hub, amount }
    case 'commission':
      return { kind: 'commission', fromAccountId: player.transit, toAccountId: hub, amount }
    case 'transit_release':
      return {
        kind: 'transit_release',
        fromAccountId: player.transit,
        toAccountId: player.wallet,
        amount,
      }
  }
}

async function createWorld(): Promise<World> {
  await clearTestDatabase()
  const players = []
  for (let index = 0; index < 2; index += 1) {
    const playerId = await insertPlayer()
    const opened = await db.transaction((tx) => ledger.openPlayerAccounts(tx, playerId))
    players.push({ wallet: opened.wallet.id, transit: opened.transit.id })
  }
  const treasury = await db.transaction((tx) => ledger.findTreasuryAccountId(tx))
  return {
    players,
    hubs: [await insertSystemAccount('hub'), await insertSystemAccount('hub')],
    contracts: [await insertSystemAccount('contract'), await insertSystemAccount('contract')],
    treasury: treasury ?? '',
  }
}

describe.runIf(runDbTests)('ledger (property, real database)', () => {
  it('keeps the sum at zero, every balance equal to its entries, no player balance below zero, and the money supply equal to the faucets minus the sinks', async () => {
    await fc.assert(
      fc.asyncProperty(
        // Each step is its own transaction; some steps are two movements of one transaction.
        fc.array(fc.array(stepArbitrary, { minLength: 1, maxLength: 3 }), {
          minLength: 1,
          maxLength: 12,
        }),
        async (transactions) => {
          const world = await createWorld()
          for (const steps of transactions) {
            // All the movements of one transaction share its player and its effective time.
            const [first] = steps
            const shared = steps.map((step) => ({ ...step, player: first.player }))
            try {
              await db.transaction((tx) =>
                ledger.post(tx, {
                  effectiveAt: new Date(START_MS + first.atSeconds * 1_000),
                  movements: shared.map((step) => movementOf(world, step)),
                }),
              )
            } catch (error) {
              // Only a player account that would go below zero may refuse a transaction.
              expect(error).toMatchObject({
                cause: { constraint: 'accounts_balance_non_negative_chk' },
              })
            }
          }

          const { rows: balances } = await pool.query<{
            kind: string
            balance: string
            entries: string
          }>(
            `select a.kind, a.balance::text, coalesce(sum(e.amount), 0)::text as entries
               from accounts a left join ledger_entries e on e.account_id = a.id
               group by a.id`,
          )
          const total = balances.reduce((sum, row) => sum + Number(row.balance), 0)
          expect(total).toBe(0)
          for (const row of balances) {
            expect(row.balance).toBe(row.entries)
            if (row.kind === 'wallet' || row.kind === 'transit') {
              expect(Number(row.balance)).toBeGreaterThanOrEqual(0)
            }
          }

          const { rows: unbalanced } = await pool.query(
            `select transaction_id from ledger_entries group by transaction_id having sum(amount) <> 0`,
          )
          expect(unbalanced).toEqual([])

          const moneySupply = balances
            .filter((row) => row.kind === 'wallet' || row.kind === 'transit')
            .reduce((sum, row) => sum + Number(row.balance), 0)
          const report = await db.transaction((tx) =>
            ledger.moneySupplyReport(tx, {
              from: null,
              to: new Date(START_MS + 3_601_000),
            }),
          )
          const faucetsMinusSinks = report.totals.reduce((sum, { kind, credits }) => {
            const tag = ledgerEntryTag(kind)
            return tag === 'faucet' ? sum + credits : tag === 'sink' ? sum - credits : sum
          }, 0)
          expect(report.closingMoneySupply).toBe(moneySupply)
          expect(faucetsMinusSinks).toBe(moneySupply)
        },
      ),
      { numRuns: 50 },
    )
  }, 60_000)
})
