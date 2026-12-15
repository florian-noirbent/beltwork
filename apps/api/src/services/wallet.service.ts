import type { WalletEntriesResponse, WalletResponse } from '@beltwork/contracts'
import type { LedgerEntryCursor } from '../application/ports/ledger.js'
import { settleStationOfPlayer } from '../application/settle-station.js'
import { readWalletEntriesPage, toWalletResponse } from '../application/wallet.js'
import { ApiError } from '../errors/api-error.js'
import type { AppServices } from '../types/api.js'
import { settleStationDeps } from './station-settlement.js'

/**
 * Reads the player's wallet: the balance they can spend and the credits in transit.
 *
 * Like `GET /v1/station`, the read is a settle with no command (ADR-0003): in one transaction it
 * locks the player's station, simulates it up to the clock time and saves it
 * (`settleStationOfPlayer`), then reads the balances before the commit, while the station lock is
 * still held. The wallet and transit accounts are rows of the station (ADR-0008, section 6), so
 * the read takes no other lock. No settle term moves credits yet: the release of credits in
 * transit at the arrival of a trip joins the settle with roadmap item `P6-13`, and this read then
 * answers the released balances with no change here.
 *
 * @param services Application services.
 * @param playerId Owner of the wallet.
 * @returns The balances.
 * @throws ApiError `wallet_not_found` when the player has no wallet: they were created before the
 *   ledger existed (roadmap section 3.8), or they have no station, which every player created
 *   since has with their wallet.
 */
export async function getWalletForPlayer(
  services: AppServices,
  playerId: string,
): Promise<WalletResponse> {
  const accounts = await settleStationOfPlayer(
    settleStationDeps(services),
    {
      playerId,
      effectiveAt: services.clock.now().getTime(),
      trigger: 'read',
    },
    (tx) => services.ledger.findPlayerAccounts(tx, playerId),
  )
  if (!accounts) {
    throw new ApiError('wallet_not_found')
  }
  return toWalletResponse(accounts)
}

/**
 * Reads one page of the player's ledger entries, newest first.
 *
 * @param services Application services.
 * @param playerId Owner of the wallet.
 * @param after The entry after which the page starts (the decoded `cursor`), or `null`.
 * @returns The page and the cursor of the next one.
 * @throws ApiError `wallet_not_found` when the player has no wallet.
 */
export async function listWalletEntriesForPlayer(
  services: AppServices,
  playerId: string,
  after: LedgerEntryCursor | null,
): Promise<WalletEntriesResponse> {
  return services.db.transaction(async (tx) => {
    const accounts = await services.ledger.findPlayerAccounts(tx, playerId)
    if (!accounts) {
      throw new ApiError('wallet_not_found')
    }
    return readWalletEntriesPage(services.ledger, tx, accounts, after, encodeWalletEntriesCursor)
  })
}

/**
 * Encodes the position after an entry as the opaque `next_cursor` of `GET /v1/wallet/entries`.
 *
 * @param cursor Effective time and id of the last entry of a page.
 * @returns Base64url of `{"effective_at": ..., "id": ...}`.
 */
export function encodeWalletEntriesCursor(cursor: LedgerEntryCursor): string {
  return Buffer.from(
    JSON.stringify({ effective_at: cursor.effectiveAt.toISOString(), id: cursor.id }),
    'utf8',
  ).toString('base64url')
}

/**
 * Decodes a cursor made by `encodeWalletEntriesCursor`.
 *
 * @param rawCursor Cursor sent by the client.
 * @returns The cursor, or `null` when it is not one `encodeWalletEntriesCursor` could have made.
 */
export function decodeWalletEntriesCursor(rawCursor: string): LedgerEntryCursor | null {
  let payload: unknown
  try {
    payload = JSON.parse(Buffer.from(rawCursor, 'base64url').toString('utf8'))
  } catch {
    return null
  }

  if (typeof payload !== 'object' || payload === null) {
    return null
  }
  const { effective_at: effectiveAtText, id } = payload as Record<string, unknown>
  if (typeof effectiveAtText !== 'string' || !Number.isSafeInteger(id) || (id as number) < 1) {
    return null
  }
  const effectiveAt = new Date(effectiveAtText)
  if (Number.isNaN(effectiveAt.getTime())) {
    return null
  }
  return { effectiveAt, id: id as number }
}
