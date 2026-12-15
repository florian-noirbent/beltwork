import type { WalletEntriesResponse, WalletResponse } from '@beltwork/contracts'
import { ledgerEntryTag } from '@beltwork/domain'
import type {
  Ledger,
  LedgerEntryCursor,
  LedgerQueries,
  PlayerAccounts,
  PlayerLedgerEntry,
} from './ports/ledger.js'

/** Entries on one page of `GET /v1/wallet/entries`. */
export const WALLET_ENTRIES_PAGE_SIZE = 50

/** What a new player's wallet starts with. */
export type OpenPlayerWalletInput = {
  playerId: string
  /** `starting_credits` of `gameconfig/new-station.json`, a whole number of at least zero. */
  startingCredits: number
  /** Creation time of the player's station, the effective time of the grant. */
  effectiveAt: Date
}

/**
 * Opens the wallet and the transit account of a new player and pays the starting grant into the
 * wallet from the treasury, as one `starting_grant` transaction (ADR-0008, section 4). With a grant
 * of zero it posts nothing. The grant locks the treasury, a system account (ADR-0003, section 5,
 * step 6), so the creations of two players queue there for the rest of their transactions.
 *
 * @param ledger The ledger.
 * @param tx Transaction that creates the player's station.
 * @param input Player, grant and effective time.
 * @returns The accounts, the grant already in the wallet.
 * @throws Error when the grant is above zero and the world bootstrap has not created the
 *   treasury: the database is not playable yet.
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

/**
 * The body of `GET /v1/wallet`.
 *
 * @param accounts The player's accounts.
 * @returns The wallet balance and the credits in transit.
 */
export function toWalletResponse(accounts: PlayerAccounts): WalletResponse {
  return {
    balance_credits: accounts.wallet.balance,
    in_transit_credits: accounts.transit.balance,
  }
}

/**
 * Reads one page of a player's entries, newest first, and the cursor of the next one. It reads one
 * entry more than a page to know whether another page follows.
 *
 * @param ledger The ledger queries.
 * @param tx Transaction of the read.
 * @param accounts The player's accounts.
 * @param after The entry after which the page starts, or `null` for the first page.
 * @param encodeCursor Turns the last entry of a full page into the `next_cursor` of the response.
 * @returns The body of `GET /v1/wallet/entries`.
 */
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
