import type { WalletEntriesResponse, WalletResponse } from '@beltwork/contracts'
import type { LedgerEntryCursor } from '../application/ports/ledger.js'
import { settleStationOfPlayer } from '../application/settle-station.js'
import { readWalletEntriesPage, toWalletResponse } from '../application/wallet.js'
import { ApiError } from '../errors/api-error.js'
import type { AppServices } from '../types/api.js'
import { settleStationDeps } from './station-settlement.js'

/**
 * Settles the station first, like `GET /v1/station`, so credits whose trip has arrived are
 * released. The balances are read under the station lock, which covers the two accounts (ADR-0008,
 * section 6).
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

function encodeWalletEntriesCursor(cursor: LedgerEntryCursor): string {
  return Buffer.from(
    JSON.stringify({ effective_at: cursor.effectiveAt.toISOString(), id: cursor.id }),
    'utf8',
  ).toString('base64url')
}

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
