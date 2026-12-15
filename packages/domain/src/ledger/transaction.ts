import { DomainError } from '../errors.js'
import { isPlayerAccountKind, type LedgerAccount } from './accounts.js'
import { isAllowedMovement, ledgerEntryTag, type LedgerEntryKind } from './entry-kinds.js'

/**
 * Ledger transactions (ADR-0008, section 3). A transaction is the set of postings written for one
 * cause: one starting grant, one trip commit, the release of one trip. It is given as movements,
 * and every movement becomes two postings of its kind: its amount taken from one account and the
 * same amount added to another. So the postings of every transaction sum to zero by construction.
 */

/** One movement of credits from one account to another. */
export interface LedgerMovement {
  readonly kind: LedgerEntryKind
  /** Account the credits leave. */
  readonly fromAccountId: string
  /** Account the credits reach. */
  readonly toAccountId: string
  /** Credits moved: a whole number of at least 1. */
  readonly amount: number
}

/** One row of the ledger: a signed amount on one account. */
export interface LedgerPosting {
  readonly accountId: string
  readonly kind: LedgerEntryKind
  /** Negative on the account the credits leave, positive on the one they reach. Never zero. */
  readonly amount: number
}

/** The net change of one account's balance in a transaction. */
export interface AccountBalanceChange {
  readonly accountId: string
  /** Sum of the transaction's postings on the account. May be zero. */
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
 * Checks a transaction and turns its movements into postings, two per movement, in the order of
 * the movements.
 *
 * A transaction is refused when:
 *
 * - it has no movement;
 * - an amount is not a whole number from 1 to `Number.MAX_SAFE_INTEGER`;
 * - a movement leaves and reaches the same account, or names an account that `accounts` lacks;
 * - a movement leaves or reaches an account kind that the rule of its entry kind does not list
 *   (`LEDGER_ENTRY_KIND_RULES`), so a faucet always goes from a system account to a player and a
 *   sink always the other way;
 * - a player account has no owner any more (its player was deleted);
 * - the player accounts of the transaction belong to more than one player. Credits never move from
 *   one player to another (ADR-0008, section 4), and one transaction has one cause, so it touches
 *   the accounts of one player at most. A transfer therefore stays within one player too.
 *
 * Whether a player account would go below zero is not checked here: the caller checks it against
 * the balances it holds under its lock, and the database refuses it in any case.
 *
 * @param movements Movements of the transaction.
 * @param accounts Every account the movements name, by id.
 * @returns The postings, which sum to zero.
 * @throws DomainError `invalid_ledger_transaction` for any of the reasons above. The callers build
 *   their movements from the rules of their feature, so this is a bug.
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
 * The net change of each account that postings touch, in ascending account id: the order in which
 * a transaction locks the accounts (ADR-0003, section 5, step 6). Ids are compared by UTF-16 code
 * units, the order of PostgreSQL's `uuid` comparison for the lowercase ids it returns.
 *
 * The amounts are added as `bigint`: a sum of safe integers may pass through a value above
 * `Number.MAX_SAFE_INTEGER`, where adding numbers rounds, and the balance would then differ from
 * the sum of its entries.
 *
 * @param postings Postings of one transaction.
 * @returns One change per account, in ascending account id.
 * @throws DomainError `invalid_ledger_transaction` when the net change of an account is not a safe
 *   integer, which no balance could take.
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
