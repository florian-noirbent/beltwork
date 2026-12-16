import type {
  LedgerEntryKindValue,
  WalletAccount,
  WalletEntriesResponse,
  WalletEntry,
  WalletResponse,
} from '@beltwork/contracts'

/**
 * The view models of the player's credits and their mapping from `GET /v1/wallet` and
 * `GET /v1/wallet/entries` (ADR-0008). Credits are whole numbers. They pay for hub trades only:
 * no building or upgrade costs credits (decision D8).
 */

/** The player's balances. */
export type Wallet = {
  /** What the player can spend. */
  balanceCredits: number
  /** What a trip commit credited and the trip's arrival at its hub has not released yet. */
  inTransitCredits: number
}

/** One ledger entry of the player's wallet or transit account. */
export type WalletEntryRow = {
  id: number
  /** Entries written together for one cause share it. */
  transactionId: string
  account: WalletAccount
  kind: LedgerEntryKindValue
  /** Positive when credits reached the account, negative when they left it. */
  amountCredits: number
  effectiveAtMs: number
}

/** One page of ledger entries, newest first. */
export type WalletEntriesPage = {
  entries: WalletEntryRow[]
  /** The cursor of the next page, or `null` on the last page. */
  nextCursor: string | null
}

/**
 * Maps `GET /v1/wallet`.
 *
 * @param wallet The parsed body.
 * @returns The view model.
 */
export function toWallet(wallet: WalletResponse): Wallet {
  return { balanceCredits: wallet.balance_credits, inTransitCredits: wallet.in_transit_credits }
}

/**
 * Maps one entry of `GET /v1/wallet/entries`.
 *
 * @param entry The parsed entry.
 * @returns The view model.
 */
export function toWalletEntryRow(entry: WalletEntry): WalletEntryRow {
  return {
    id: entry.id,
    transactionId: entry.transaction_id,
    account: entry.account,
    kind: entry.kind,
    amountCredits: entry.amount_credits,
    effectiveAtMs: Date.parse(entry.effective_at),
  }
}

/**
 * Maps a page of `GET /v1/wallet/entries`.
 *
 * @param response The parsed body.
 * @returns The page.
 */
export function toWalletEntriesPage(response: WalletEntriesResponse): WalletEntriesPage {
  return { entries: response.entries.map(toWalletEntryRow), nextCursor: response.next_cursor }
}

/** The label of each kind of ledger entry, as the ledger list shows it. */
const LEDGER_ENTRY_KIND_LABELS: Record<LedgerEntryKindValue, string> = {
  starting_grant: 'Starting grant',
  hub_sale: 'Sale at a hub',
  contract_reward: 'Contract reward',
  hub_purchase: 'Purchase at a hub',
  commission: 'Trade Dock commission',
  transit_release: 'Freighter arrived: credits released',
}

/**
 * The label of a kind of ledger entry.
 *
 * @param kind The kind.
 * @returns The text.
 */
export function ledgerEntryKindLabel(kind: LedgerEntryKindValue): string {
  return LEDGER_ENTRY_KIND_LABELS[kind]
}

/** The label of each of the player's accounts. */
const WALLET_ACCOUNT_LABELS: Record<WalletAccount, string> = {
  wallet: 'Wallet',
  transit: 'In transit',
}

/**
 * The label of one of the player's accounts.
 *
 * @param account The account.
 * @returns The text.
 */
export function walletAccountLabel(account: WalletAccount): string {
  return WALLET_ACCOUNT_LABELS[account]
}
