import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { isPlayerAccountKind, type LedgerAccount } from './accounts.js'
import {
  isAllowedMovement,
  LEDGER_ENTRY_KINDS,
  moneySupplyChange,
  type LedgerEntryKind,
} from './entry-kinds.js'
import { accountBalanceChanges, ledgerPostings, type LedgerMovement } from './transaction.js'

/** One player's two accounts and one account of each system kind. */
const accounts: readonly LedgerAccount[] = [
  { id: '1', kind: 'wallet', playerId: 'p' },
  { id: '2', kind: 'transit', playerId: 'p' },
  { id: '3', kind: 'hub', playerId: null },
  { id: '4', kind: 'hub', playerId: null },
  { id: '5', kind: 'contract', playerId: null },
  { id: '6', kind: 'treasury', playerId: null },
]
const accountsById = new Map(accounts.map((account) => [account.id, account]))

/** Every movement the rules allow between these accounts, without its amount. */
const allowedMovements: Array<Omit<LedgerMovement, 'amount'>> = LEDGER_ENTRY_KINDS.flatMap(
  (kind: LedgerEntryKind) =>
    accounts.flatMap((from) =>
      accounts
        .filter((to) => isAllowedMovement(kind, from.kind, to.kind))
        .map((to) => ({ kind, fromAccountId: from.id, toAccountId: to.id })),
    ),
)

const movementsArbitrary = fc.array(
  fc
    .record({
      movement: fc.constantFrom(...allowedMovements),
      amount: fc.integer({ min: 1, max: 1_000_000_000 }),
    })
    .map(({ movement, amount }) => ({ ...movement, amount })),
  { minLength: 1, maxLength: 12 },
)

describe('ledger transactions (property)', () => {
  it('sum to zero, and change the money supply by the faucets minus the sinks', () => {
    fc.assert(
      fc.property(movementsArbitrary, (movements) => {
        const postings = ledgerPostings(movements, accountsById)
        const changes = accountBalanceChanges(postings)

        expect(postings.reduce((sum, posting) => sum + posting.amount, 0)).toBe(0)
        expect(changes.reduce((sum, { change }) => sum + change, 0)).toBe(0)

        const playerChange = changes
          .filter(({ accountId }) => isPlayerAccountKind(accountsById.get(accountId)!.kind))
          .reduce((sum, { change }) => sum + change, 0)
        const expected = movements.reduce(
          (sum, movement) => sum + moneySupplyChange(movement.kind, movement.amount),
          0,
        )
        expect(playerChange).toBe(expected)
      }),
    )
  })
})
