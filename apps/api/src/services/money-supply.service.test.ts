import { describe, expect, it } from 'vitest'
import type { MoneySupplyReport } from '../application/ports/ledger.js'
import { db } from '../db/client.js'
import { addLedgerCollector, createAppMetrics } from '../observability/app-metrics.js'
import { createTestServices } from '../test/createTestServices.js'
import { insertPlayer, insertSystemAccount } from '../test/ledgerFixtures.js'
import { createTestClock, TEST_CLOCK_START } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { buildTestServerWithServices } from '../test/testServer.js'
import { readMoneySupplyReport } from './money-supply.service.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'

describe('addLedgerCollector', () => {
  it('sets the money supply and the credits of every entry kind, labelled with its tag', async () => {
    const metrics = createAppMetrics()
    const report: MoneySupplyReport = {
      openingMoneySupply: 0,
      closingMoneySupply: 155,
      totals: [
        { kind: 'starting_grant', credits: 100 },
        { kind: 'hub_sale', credits: 60 },
        { kind: 'contract_reward', credits: 0 },
        { kind: 'hub_purchase', credits: 0 },
        { kind: 'commission', credits: 5 },
        { kind: 'transit_release', credits: 55 },
      ],
    }
    addLedgerCollector(metrics, () => Promise.resolve(report))

    const text = await metrics.registry.render()

    expect(text).toContain('# TYPE beltwork_money_supply_credits gauge')
    expect(text).toContain('beltwork_money_supply_credits 155\n')
    expect(text).toContain(
      'beltwork_ledger_entry_kind_credits{kind="starting_grant",tag="faucet"} 100\n',
    )
    expect(text).toContain('beltwork_ledger_entry_kind_credits{kind="hub_sale",tag="faucet"} 60\n')
    expect(text).toContain(
      'beltwork_ledger_entry_kind_credits{kind="contract_reward",tag="faucet"} 0\n',
    )
    expect(text).toContain('beltwork_ledger_entry_kind_credits{kind="hub_purchase",tag="sink"} 0\n')
    expect(text).toContain('beltwork_ledger_entry_kind_credits{kind="commission",tag="sink"} 5\n')
    expect(text).toContain(
      'beltwork_ledger_entry_kind_credits{kind="transit_release",tag="transfer"} 55\n',
    )
  })
})

describe.runIf(runDbTests)('readMoneySupplyReport', () => {
  it('reads the ledger up to the clock time, and the API reports it on GET /metrics', async () => {
    await clearTestDatabase()
    const clock = createTestClock()
    const services = createTestServices({ clock })
    const playerId = await insertPlayer()
    const hub = await insertSystemAccount('hub')
    await db.transaction(async (tx) => {
      const { wallet, transit } = await services.ledger.openPlayerAccounts(tx, playerId)
      const treasury = (await services.ledger.findTreasuryAccountId(tx)) ?? ''
      await services.ledger.post(tx, {
        effectiveAt: new Date(TEST_CLOCK_START.getTime() - 60_000),
        movements: [
          {
            kind: 'starting_grant',
            fromAccountId: treasury,
            toAccountId: wallet.id,
            amount: 1_000,
          },
        ],
      })
      await services.ledger.post(tx, {
        effectiveAt: new Date(TEST_CLOCK_START.getTime() - 30_000),
        movements: [
          { kind: 'hub_sale', fromAccountId: hub, toAccountId: transit.id, amount: 200 },
          { kind: 'commission', fromAccountId: transit.id, toAccountId: hub, amount: 20 },
          { kind: 'hub_purchase', fromAccountId: wallet.id, toAccountId: hub, amount: 300 },
        ],
      })
    })

    const report = await readMoneySupplyReport(services)
    expect(report.closingMoneySupply).toBe(880)
    expect(report.totals.find((total) => total.kind === 'hub_purchase')?.credits).toBe(300)
    // An end before the second transaction leaves it out.
    expect(
      (
        await readMoneySupplyReport(services, {
          from: null,
          to: new Date(TEST_CLOCK_START.getTime() - 30_000),
        })
      ).closingMoneySupply,
    ).toBe(1_000)

    const { app } = buildTestServerWithServices({ clock, checkReadiness: async () => {} })
    const metrics = (await app.inject({ method: 'GET', url: '/metrics' })).body
    expect(metrics).toContain('beltwork_money_supply_credits 880\n')
    expect(metrics).toContain(
      'beltwork_ledger_entry_kind_credits{kind="starting_grant",tag="faucet"} 1000\n',
    )
    expect(metrics).toContain(
      'beltwork_ledger_entry_kind_credits{kind="hub_sale",tag="faucet"} 200\n',
    )
    expect(metrics).toContain(
      'beltwork_ledger_entry_kind_credits{kind="commission",tag="sink"} 20\n',
    )
    expect(metrics).toContain(
      'beltwork_ledger_entry_kind_credits{kind="hub_purchase",tag="sink"} 300\n',
    )
  })
})
