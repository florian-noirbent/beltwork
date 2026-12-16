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
 * The ledger of the economy harness (roadmap item `P7-06`): the accounts of ADR-0008 kept in
 * memory, with every transaction checked by the domain's `ledgerPostings`, as the API's ledger
 * port does before it writes. It holds one wallet and one transit account per player, one account
 * per hub, one contract account per issuing hub and the treasury, and it keeps every posting with
 * its instant, so the report can sum the entries of any interval by kind and tag.
 */

/** One posting of the harness ledger, with the instant of its transaction. */
export interface HarnessPosting {
  readonly at: number
  readonly accountId: string
  readonly kind: LedgerEntryKind
  /** Negative on the account the credits leave, positive on the one they reach. */
  readonly amount: number
}

/** The account id of a player's wallet. */
export function walletAccountId(playerId: string): string {
  return `wallet:${playerId}`
}

/** The account id of a player's transit account. */
export function transitAccountId(playerId: string): string {
  return `transit:${playerId}`
}

/** The account id of a hub, which pays for what it buys and receives what it sells. */
export function hubAccountId(hubId: string): string {
  return `hub:${hubId}`
}

/** The account id of the contract account of an issuing hub. */
export function contractAccountId(hubId: string): string {
  return `contract:${hubId}`
}

/** The account id of the treasury, which pays the starting grant. */
export const TREASURY_ACCOUNT_ID = 'treasury'

/** The ledger: accounts, balances and every posting. */
export class HarnessLedger {
  private readonly accounts = new Map<string, LedgerAccount>()
  private readonly balances = new Map<string, number>()
  private readonly allPostings: HarnessPosting[] = []

  /**
   * @param hubIds Every hub, each with a hub account.
   * @param issuerHubIds Every issuing hub, each with a contract account.
   */
  constructor(hubIds: readonly string[], issuerHubIds: readonly string[]) {
    this.open({ id: TREASURY_ACCOUNT_ID, kind: 'treasury', playerId: null })
    for (const hubId of hubIds) {
      this.open({ id: hubAccountId(hubId), kind: 'hub', playerId: null })
    }
    for (const hubId of issuerHubIds) {
      this.open({ id: contractAccountId(hubId), kind: 'contract', playerId: null })
    }
  }

  /**
   * Opens the wallet and the transit account of a player, both at zero.
   *
   * @param playerId The player.
   */
  openPlayer(playerId: string): void {
    this.open({ id: walletAccountId(playerId), kind: 'wallet', playerId })
    this.open({ id: transitAccountId(playerId), kind: 'transit', playerId })
  }

  /**
   * Posts one transaction: checks it with `ledgerPostings`, applies the net change of every account
   * and keeps the postings.
   *
   * @param at The instant of the transaction.
   * @param movements Its movements, at least one.
   * @throws DomainError `invalid_ledger_transaction` for a transaction the rules refuse.
   * @throws Error when a player account would go below zero, which the database refuses.
   */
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

  /** The balance of an account, zero for an account it does not hold. */
  balance(accountId: string): number {
    return this.balances.get(accountId) ?? 0
  }

  /** The money supply: the sum of every wallet and transit balance (ADR-0008, section 4). */
  moneySupply(): number {
    let supply = 0
    for (const [accountId, account] of this.accounts) {
      if (isPlayerAccountKind(account.kind)) {
        supply += this.balance(accountId)
      }
    }
    return supply
  }

  /** The sum of every balance, zero when every transaction balanced. */
  balanceSum(): number {
    let sum = 0
    for (const balance of this.balances.values()) {
      sum += balance
    }
    return sum
  }

  /** Every posting, in the order posted. */
  postings(): readonly HarnessPosting[] {
    return this.allPostings
  }

  /**
   * The credits moved by each entry kind in `[from, to)`: the sum of the positive postings of the
   * kind, which is the sum of the amounts of its movements.
   *
   * @param from Start of the interval, included.
   * @param to End of the interval, excluded.
   * @returns Credits by kind; a kind without entries is absent.
   */
  totalsByKind(from: number, to: number): Map<LedgerEntryKind, number> {
    const totals = new Map<LedgerEntryKind, number>()
    for (const posting of this.allPostings) {
      if (posting.at >= from && posting.at < to && posting.amount > 0) {
        totals.set(posting.kind, (totals.get(posting.kind) ?? 0) + posting.amount)
      }
    }
    return totals
  }

  /**
   * The change of the money supply in `[from, to)` computed from the entries: the faucet movements
   * minus the sink movements (`moneySupplyChange`), for a check against the balances.
   */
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
