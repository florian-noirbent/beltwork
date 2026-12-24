import {
  accountBalanceChanges,
  isPlayerAccountKind,
  ledgerPostings,
  moneySupplyChange,
  type LedgerAccount,
  type LedgerEntryKind,
  type LedgerMovement,
} from '../../src/index.js'

/**
 * The accounts of ADR-0008 kept in memory, with every transaction checked by the domain's
 * `ledgerPostings`. It keeps every posting with its instant, so the report can sum any interval.
 */

interface HarnessPosting {
  readonly at: number
  readonly accountId: string
  readonly kind: LedgerEntryKind
  /** Negative on the account the credits leave, positive on the one they reach. */
  readonly amount: number
}

export function walletAccountId(playerId: string): string {
  return `wallet:${playerId}`
}

export function transitAccountId(playerId: string): string {
  return `transit:${playerId}`
}

/** The hub pays for what it buys and receives what it sells. */
export function hubAccountId(hubId: string): string {
  return `hub:${hubId}`
}

export function contractAccountId(hubId: string): string {
  return `contract:${hubId}`
}

/** It pays the starting grant. */
export const TREASURY_ACCOUNT_ID = 'treasury'

export class HarnessLedger {
  private readonly accounts = new Map<string, LedgerAccount>()
  private readonly balances = new Map<string, number>()
  private readonly allPostings: HarnessPosting[] = []

  constructor(hubIds: readonly string[], issuerHubIds: readonly string[]) {
    this.open({ id: TREASURY_ACCOUNT_ID, kind: 'treasury', playerId: null })
    for (const hubId of hubIds) {
      this.open({ id: hubAccountId(hubId), kind: 'hub', playerId: null })
    }
    for (const hubId of issuerHubIds) {
      this.open({ id: contractAccountId(hubId), kind: 'contract', playerId: null })
    }
  }

  /** Both accounts at zero. */
  openPlayer(playerId: string): void {
    this.open({ id: walletAccountId(playerId), kind: 'wallet', playerId })
    this.open({ id: transitAccountId(playerId), kind: 'transit', playerId })
  }

  post(at: number, movements: readonly LedgerMovement[]): void {
    const postings = ledgerPostings(movements, this.accounts)
    for (const { accountId, change } of accountBalanceChanges(postings)) {
      const balance = this.balance(accountId) + change
      const account = this.accounts.get(accountId)
      if (account !== undefined && isPlayerAccountKind(account.kind) && balance < 0) {
        throw new Error(`account ${accountId} would go below zero: ${String(balance)}`)
      }
      this.balances.set(accountId, balance)
    }
    this.allPostings.push(...postings.map((posting) => ({ at, ...posting })))
  }

  balance(accountId: string): number {
    return this.balances.get(accountId) ?? 0
  }

  /** Every wallet and transit balance (ADR-0008, section 4). */
  moneySupply(): number {
    let supply = 0
    for (const [accountId, account] of this.accounts) {
      if (isPlayerAccountKind(account.kind)) {
        supply += this.balance(accountId)
      }
    }
    return supply
  }

  /** Zero when every transaction balanced. */
  balanceSum(): number {
    let sum = 0
    for (const balance of this.balances.values()) {
      sum += balance
    }
    return sum
  }

  /** In the order posted. */
  postings(): readonly HarnessPosting[] {
    return this.allPostings
  }

  /** In `[from, to)`: the sum of the positive postings of each kind. */
  totalsByKind(from: number, to: number): Map<LedgerEntryKind, number> {
    const totals = new Map<LedgerEntryKind, number>()
    for (const posting of this.allPostings) {
      if (posting.at >= from && posting.at < to && posting.amount > 0) {
        totals.set(posting.kind, (totals.get(posting.kind) ?? 0) + posting.amount)
      }
    }
    return totals
  }

  /** Computed from the entries of `[from, to)`, for a check against the balances. */
  moneySupplyChangeBetween(from: number, to: number): number {
    let change = 0
    for (const [kind, amount] of this.totalsByKind(from, to)) {
      change += moneySupplyChange(kind, amount)
    }
    return change
  }

  private open(account: LedgerAccount): void {
    if (this.accounts.has(account.id)) {
      throw new Error(`account ${account.id} is already open`)
    }
    this.accounts.set(account.id, account)
  }
}
