import { describe, expect, it } from 'vitest'
import { expectDomainError } from '../test-support/expect-domain-error.js'
import type { LedgerAccount } from './accounts.js'
import { accountBalanceChanges, ledgerPostings, type LedgerMovement } from './transaction.js'

const treasury: LedgerAccount = { id: 'a0', kind: 'treasury', playerId: null }
const hub: LedgerAccount = { id: 'a1', kind: 'hub', playerId: null }
const wallet: LedgerAccount = { id: 'b2', kind: 'wallet', playerId: 'p1' }
const transit: LedgerAccount = { id: 'b1', kind: 'transit', playerId: 'p1' }
const otherWallet: LedgerAccount = { id: 'c1', kind: 'wallet', playerId: 'p2' }
const orphanWallet: LedgerAccount = { id: 'c2', kind: 'wallet', playerId: null }

const accounts = new Map(
  [treasury, hub, wallet, transit, otherWallet, orphanWallet].map((account) => [
    account.id,
    account,
  ]),
)

function movement(
  kind: LedgerMovement['kind'],
  from: LedgerAccount,
  to: LedgerAccount,
  amount: number,
): LedgerMovement {
  return { kind, fromAccountId: from.id, toAccountId: to.id, amount }
}

describe('ledgerPostings', () => {
  it('turns each movement into a negative and a positive posting of its kind', () => {
    expect(ledgerPostings([movement('starting_grant', treasury, wallet, 500)], accounts)).toEqual([
      { accountId: 'a0', kind: 'starting_grant', amount: -500 },
      { accountId: 'b2', kind: 'starting_grant', amount: 500 },
    ])
  })

  it('accepts several movements of different kinds for one player', () => {
    const postings = ledgerPostings(
      [
        movement('hub_sale', hub, transit, 300),
        movement('commission', transit, hub, 15),
        movement('hub_purchase', transit, hub, 285),
        movement('hub_purchase', wallet, hub, 40),
      ],
      accounts,
    )
    expect(postings).toHaveLength(8)
    expect(postings.reduce((sum, posting) => sum + posting.amount, 0)).toBe(0)
  })

  it.each([
    ['no movement', []],
    ['a zero amount', [movement('starting_grant', treasury, wallet, 0)]],
    ['a negative amount', [movement('starting_grant', treasury, wallet, -5)]],
    ['a fractional amount', [movement('starting_grant', treasury, wallet, 1.5)]],
    ['an unsafe amount', [movement('starting_grant', treasury, wallet, 2 ** 53)]],
    ['one account on both sides', [movement('hub_purchase', hub, hub, 5)]],
    [
      'an unknown account',
      [{ kind: 'starting_grant', fromAccountId: 'a0', toAccountId: 'zz', amount: 5 }],
    ],
    ['a faucet from the wrong system account', [movement('starting_grant', hub, wallet, 5)]],
    ['a faucet into the wrong player account', [movement('hub_sale', hub, wallet, 5)]],
    ['a sink in the faucet direction', [movement('commission', hub, transit, 5)]],
    ['a transfer backwards', [movement('transit_release', wallet, transit, 5)]],
    [
      'a player account whose player was deleted',
      [movement('starting_grant', treasury, orphanWallet, 5)],
    ],
    [
      'the accounts of two players',
      [
        movement('starting_grant', treasury, wallet, 5),
        movement('starting_grant', treasury, otherWallet, 5),
      ],
    ],
  ] satisfies Array<[string, LedgerMovement[]]>)('refuses %s', (_label, movements) => {
    expectDomainError(() => ledgerPostings(movements, accounts), 'invalid_ledger_transaction')
  })
})

describe('accountBalanceChanges', () => {
  it('sums the postings of each account, in ascending account id, keeping a net change of zero', () => {
    const postings = ledgerPostings(
      [
        movement('hub_sale', hub, transit, 300),
        movement('hub_purchase', transit, hub, 300),
        movement('hub_purchase', wallet, hub, 40),
      ],
      accounts,
    )
    expect(accountBalanceChanges(postings)).toEqual([
      { accountId: 'a1', change: 40 },
      { accountId: 'b1', change: 0 },
      { accountId: 'b2', change: -40 },
    ])
  })

  it('adds amounts exactly when their running sum passes the largest safe integer', () => {
    const largest = Number.MAX_SAFE_INTEGER
    const postings = ledgerPostings(
      [
        movement('hub_sale', hub, transit, largest),
        movement('hub_sale', hub, transit, 3),
        movement('hub_sale', hub, transit, 1),
        movement('hub_purchase', transit, hub, largest),
      ],
      accounts,
    )
    // Added as numbers, the transit postings give 5: 2^53 + 3 is not a number and rounds up.
    expect(largest + 3 + 1 - largest).toBe(5)
    expect(accountBalanceChanges(postings)).toEqual([
      { accountId: 'a1', change: -4 },
      { accountId: 'b1', change: 4 },
    ])
  })

  it('refuses a net change that is not a safe integer', () => {
    const postings = ledgerPostings(
      [
        movement('hub_sale', hub, transit, Number.MAX_SAFE_INTEGER),
        movement('hub_sale', hub, transit, 1),
      ],
      accounts,
    )
    expectDomainError(() => accountBalanceChanges(postings), 'invalid_ledger_transaction')
  })
})
