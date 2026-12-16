import {
  walletEntriesResponseSchema,
  walletEntrySchema,
  walletResponseSchema,
} from '@beltwork/contracts'
import { fixtureBuilder, fixtureId } from './apiResponses'

/**
 * API response fixtures of the wallet (`GET /v1/wallet` and `GET /v1/wallet/entries`), built from
 * the schemas of `@beltwork/contracts` like those of `apiResponses.ts`.
 */

/** The balances of a new player: 5,000 credits, nothing in transit. */
export const buildWalletResponse = fixtureBuilder(walletResponseSchema, {
  balance_credits: 5_000,
  in_transit_credits: 0,
})

/** The starting grant of a new player. */
export const buildWalletEntry = fixtureBuilder(walletEntrySchema, {
  id: 1,
  transaction_id: fixtureId(801),
  account: 'wallet',
  kind: 'starting_grant',
  tag: 'faucet',
  amount_credits: 5_000,
  effective_at: '2026-12-16T11:00:00.000Z',
})

/** The last page of a ledger that holds only the starting grant. */
export const buildWalletEntriesResponse = fixtureBuilder(walletEntriesResponseSchema, {
  entries: [buildWalletEntry()],
  next_cursor: null,
})
