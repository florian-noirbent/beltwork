import type { WalletEntriesResponse, WalletResponse } from '@beltwork/contracts'
import { ledgerEntryTag } from '@beltwork/domain'
import type {
  Ledger,
  LedgerEntryCursor,
  LedgerQueries,
  PlayerAccounts,
  PlayerLedgerEntry,
} from './ports/ledger.js'

export const WALLET_ENTRIES_PAGE_SIZE = 50

type OpenPlayerWalletInput = {
  playerId: string
  /** A whole number of at least zero. */
  startingCredits: number
  /** The creation time of the player's station. */
  effectiveAt: Date
}

/**
 * Creates the accounts of a new player and pays the starting grant from the treasury (ADR-0008,
 * section 4). The grant locks the treasury, so the creations of two players queue there.
 */
export async function openPlayerWallet<TTx>(
  ledger: Ledger<TTx>,
  tx: TTx,
  input: OpenPlayerWalletInput,
): Promise<PlayerAccounts> {
  const accounts = await ledger.openPlayerAccounts(tx, input.playerId)
  if (input.startingCredits === 0) {
    return accounts
  }

  const treasuryId = await ledger.findTreasuryAccountId(tx)
  if (treasuryId === null) {
    throw new Error(
      'the treasury account does not exist: run `npm run world:bootstrap` before players join',
    )
  }
  await ledger.post(tx, {
    effectiveAt: input.effectiveAt,
    movements: [
      {
        kind: 'starting_grant',
        fromAccountId: treasuryId,
        toAccountId: accounts.wallet.id,
        amount: input.startingCredits,
      },
    ],
  })

  return {
    ...accounts,
    wallet: { ...accounts.wallet, balance: accounts.wallet.balance + input.startingCredits },
  }
}

export function toWalletResponse(accounts: PlayerAccounts): WalletResponse {
  return {
    balance_credits: accounts.wallet.balance,
    in_transit_credits: accounts.transit.balance,
  }
}

/** Reads one entry more than a page to know whether another page follows. */
export async function readWalletEntriesPage<TTx>(
  ledger: LedgerQueries<TTx>,
  tx: TTx,
  accounts: PlayerAccounts,
  after: LedgerEntryCursor | null,
  encodeCursor: (cursor: LedgerEntryCursor) => string,
): Promise<WalletEntriesResponse> {
  const entries = await ledger.listPlayerEntries(tx, accounts, {
    after,
    limit: WALLET_ENTRIES_PAGE_SIZE + 1,
  })
  const page = entries.slice(0, WALLET_ENTRIES_PAGE_SIZE)
  const last = page.at(-1)

  return {
    entries: page.map(toWalletEntry),
    next_cursor:
      entries.length > WALLET_ENTRIES_PAGE_SIZE && last
        ? encodeCursor({ effectiveAt: last.effectiveAt, id: last.id })
        : null,
  }
}

function toWalletEntry(entry: PlayerLedgerEntry): WalletEntriesResponse['entries'][number] {
  return {
    id: entry.id,
    transaction_id: entry.transactionId,
    account: entry.account,
    kind: entry.kind,
    tag: ledgerEntryTag(entry.kind),
    amount_credits: entry.amount,
    effective_at: entry.effectiveAt.toISOString(),
  }
}
