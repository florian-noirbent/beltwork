import { DomainError } from '../errors.js'
import { isPlayerAccountKind, type LedgerAccount } from './accounts.js'
import { isAllowedMovement, ledgerEntryTag, type LedgerEntryKind } from './entry-kinds.js'

export interface LedgerMovement {
  readonly kind: LedgerEntryKind
  readonly fromAccountId: string
  readonly toAccountId: string
  readonly amount: number
}

export interface LedgerPosting {
  readonly accountId: string
  readonly kind: LedgerEntryKind
  /** Negative on the account the credits leave, positive on the one they reach. */
  readonly amount: number
}

interface AccountBalanceChange {
  readonly accountId: string
  readonly change: number
}

function refuse(message: string): never {
  throw new DomainError('invalid_ledger_transaction', message)
}

function accountOf(
  accounts: ReadonlyMap<string, LedgerAccount>,
  accountId: string,
  index: number,
): LedgerAccount {
  const account = accounts.get(accountId)
  if (!account) {
    refuse(`movement ${String(index)}: unknown account ${accountId}`)
  }
  return account
}

/**
 * Turns the movements of one transaction into postings, two per movement, so they sum to zero
 * (ADR-0008, section 3). It refuses a movement that its entry kind does not allow, an account whose
 * player was deleted, and a transaction that touches more than one player. The caller checks that
 * no player account goes below zero.
 */
export function ledgerPostings(
  movements: readonly LedgerMovement[],
  accounts: ReadonlyMap<string, LedgerAccount>,
): LedgerPosting[] {
  if (movements.length === 0) {
    refuse('a transaction needs at least one movement')
  }

  const players = new Set<string>()
  const postings: LedgerPosting[] = []
  movements.forEach((movement, index) => {
    const { kind, amount } = movement
    if (!Number.isSafeInteger(amount) || amount < 1) {
      refuse(
        `movement ${String(index)}: amount must be a whole number of at least 1, got ${String(amount)}`,
      )
    }
    if (movement.fromAccountId === movement.toAccountId) {
      refuse(`movement ${String(index)}: leaves and reaches the same account`)
    }
    const from = accountOf(accounts, movement.fromAccountId, index)
    const to = accountOf(accounts, movement.toAccountId, index)
    if (!isAllowedMovement(kind, from.kind, to.kind)) {
      refuse(
        `movement ${String(index)}: a ${ledgerEntryTag(kind)} of kind ${kind} cannot move credits from a ${from.kind} account to a ${to.kind} account`,
      )
    }
    for (const account of [from, to]) {
      if (isPlayerAccountKind(account.kind)) {
        if (account.playerId === null) {
          refuse(`movement ${String(index)}: account ${account.id} has no player any more`)
        }
        players.add(account.playerId)
      }
    }
    postings.push({ accountId: from.id, kind, amount: -amount }, { accountId: to.id, kind, amount })
  })

  if (players.size > 1) {
    refuse('a transaction touches the accounts of one player at most')
  }

  return postings
}

/**
 * The net change of each account, in ascending account id: the order in which a transaction locks
 * them (ADR-0003, section 5). Ids compare by code unit, PostgreSQL's order for lowercase uuids. The amounts are added as `bigint`, since a sum of safe integers may
 * pass through an unsafe one.
 */
export function accountBalanceChanges(postings: readonly LedgerPosting[]): AccountBalanceChange[] {
  const changes = new Map<string, bigint>()
  for (const posting of postings) {
    changes.set(posting.accountId, (changes.get(posting.accountId) ?? 0n) + BigInt(posting.amount))
  }
  return [...changes.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([accountId, exactChange]) => {
      const change = Number(exactChange)
      if (!Number.isSafeInteger(change)) {
        refuse(
          `the net change of account ${accountId} is not a safe integer: ${String(exactChange)}`,
        )
      }
      return { accountId, change }
    })
}
