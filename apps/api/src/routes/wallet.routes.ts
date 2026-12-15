import { apiRoutes } from '@beltwork/contracts'
import type { FastifyInstance } from 'fastify'
import type { LedgerEntryCursor } from '../application/ports/ledger.js'
import { ApiError } from '../errors/api-error.js'
import { registerContractRoute, type ContractRouteHandler } from '../http/contract-route.js'
import { requireSession } from '../http/session.js'
import {
  decodeWalletEntriesCursor,
  getWalletForPlayer,
  listWalletEntriesForPlayer,
} from '../services/wallet.service.js'
import type { AppServices, ResolvedAuthSession } from '../types/api.js'

const routes = apiRoutes.wallet

/**
 * Decodes the `cursor` query parameter.
 *
 * @param rawCursor Value of the parameter, if sent.
 * @returns The cursor, or `null` for the first page.
 * @throws ApiError `invalid_payload` when the cursor cannot be decoded.
 */
function parseWalletEntriesCursor(rawCursor: string | undefined): LedgerEntryCursor | null {
  if (!rawCursor) {
    return null
  }

  const cursor = decodeWalletEntriesCursor(rawCursor)
  if (!cursor) {
    throw new ApiError('invalid_payload', [
      { code: 'custom', path: ['cursor'], message: 'Invalid wallet entries cursor' },
    ])
  }
  return cursor
}

/**
 * Registers the wallet routes: `GET /v1/wallet` and `GET /v1/wallet/entries`.
 *
 * @param app Fastify instance.
 * @param services Services the handlers use.
 */
export function registerWalletRoutes(app: FastifyInstance, services: AppServices): void {
  const handleWallet: ContractRouteHandler<typeof routes.getWallet, ResolvedAuthSession> = (
    _request,
    _reply,
    { auth },
  ) => getWalletForPlayer(services, auth.playerId)

  const handleEntries: ContractRouteHandler<typeof routes.listEntries, ResolvedAuthSession> = (
    _request,
    _reply,
    { auth, query },
  ) => listWalletEntriesForPlayer(services, auth.playerId, parseWalletEntriesCursor(query.cursor))

  const session = requireSession(services)
  registerContractRoute(app, routes.getWallet, handleWallet, session)
  registerContractRoute(app, routes.listEntries, handleEntries, session)
}
