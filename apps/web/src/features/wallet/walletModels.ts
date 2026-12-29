import type {
  LedgerEntryKindValue,
  WalletAccount,
  WalletEntriesResponse,
  WalletEntry,
  WalletResponse,
} from '@beltwork/contracts'

export type Wallet = {
  /** What the player can spend. */
  balanceCredits: number
  /** What a trip commit credited and the trip's arrival at its hub has not released yet. */
  inTransitCredits: number
}

export type WalletEntryRow = {
  id: number
  /** Entries written together for one cause share it. */
  transactionId: string
  account: WalletAccount
  kind: LedgerEntryKindValue
  /** Negative when the credits left the account. */
  amountCredits: number
  effectiveAtMs: number
}

export type WalletEntriesPage = {
  entries: WalletEntryRow[]
  nextCursor: string | null
}

export function toWallet(wallet: WalletResponse): Wallet {
  return { balanceCredits: wallet.balance_credits, inTransitCredits: wallet.in_transit_credits }
}

function toWalletEntryRow(entry: WalletEntry): WalletEntryRow {
  return {
    id: entry.id,
    transactionId: entry.transaction_id,
    account: entry.account,
    kind: entry.kind,
    amountCredits: entry.amount_credits,
    effectiveAtMs: Date.parse(entry.effective_at),
  }
}

export function toWalletEntriesPage(response: WalletEntriesResponse): WalletEntriesPage {
  return { entries: response.entries.map(toWalletEntryRow), nextCursor: response.next_cursor }
}

const LEDGER_ENTRY_KIND_LABELS: Record<LedgerEntryKindValue, string> = {
  starting_grant: 'Starting grant',
  shop_grant: 'Store purchase',
  daily_gift: 'Daily gift',
  hub_sale: 'Sale at a hub',
  contract_reward: 'Contract reward',
  hub_purchase: 'Purchase at a hub',
  commission: 'Trade Dock commission',
  transit_release: 'Freighter arrived: credits released',
}

export function ledgerEntryKindLabel(kind: LedgerEntryKindValue): string {
  return LEDGER_ENTRY_KIND_LABELS[kind]
}

const WALLET_ACCOUNT_LABELS: Record<WalletAccount, string> = {
  wallet: 'Wallet',
  transit: 'In transit',
}

export function walletAccountLabel(account: WalletAccount): string {
  return WALLET_ACCOUNT_LABELS[account]
}
