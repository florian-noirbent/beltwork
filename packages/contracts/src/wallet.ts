import { z } from 'zod'
import { countSchema, entityIdSchema, isoDateTimeSchema, singleQueryValueSchema } from './common.js'
import { apiErrorSchema, invalidPayloadErrorSchema, unauthorizedErrorSchema } from './errors.js'
import type { RouteContract } from './route.js'

/**
 * The accounts a player owns (ADR-0008, section 2): `wallet` holds what the player can spend, and
 * `transit` what they have been credited at a commit and cannot spend until the freighter arrives.
 * The same values as `PLAYER_ACCOUNT_KINDS` of `@beltwork/domain`, which this package cannot import;
 * a test of the API checks that the lists are equal.
 */
export const WALLET_ACCOUNTS = ['wallet', 'transit'] as const

/**
 * Kinds of ledger entries (ADR-0008, section 4), as `LEDGER_ENTRY_KINDS` of `@beltwork/domain`.
 */
export const LEDGER_ENTRY_KIND_VALUES = [
  'starting_grant',
  'hub_sale',
  'contract_reward',
  'hub_purchase',
  'commission',
  'transit_release',
] as const

/** Tags of entry kinds, as `LEDGER_ENTRY_TAGS` of `@beltwork/domain`. */
export const LEDGER_ENTRY_TAG_VALUES = ['faucet', 'sink', 'transfer'] as const

export const walletAccountSchema = z.enum(WALLET_ACCOUNTS)
export const ledgerEntryKindSchema = z.enum(LEDGER_ENTRY_KIND_VALUES)
export const ledgerEntryTagSchema = z.enum(LEDGER_ENTRY_TAG_VALUES)

export type WalletAccount = z.infer<typeof walletAccountSchema>
export type LedgerEntryKindValue = z.infer<typeof ledgerEntryKindSchema>
export type LedgerEntryTagValue = z.infer<typeof ledgerEntryTagSchema>

/**
 * `GET /v1/wallet` body: the player's balances, in whole credits. `balance_credits` is what the
 * player can spend; `in_transit_credits` is what a commit credited and the arrival of its trip has
 * not released yet.
 */
export const walletResponseSchema = z.strictObject({
  balance_credits: countSchema,
  in_transit_credits: countSchema,
})

export type WalletResponse = z.infer<typeof walletResponseSchema>

/**
 * `GET /v1/wallet/entries` query string. `cursor` is the opaque `next_cursor` of a previous page,
 * given at most once; the route answers `400 invalid_payload` when it cannot be decoded.
 */
export const walletEntriesQuerySchema = z.object({
  cursor: singleQueryValueSchema.optional(),
})

export type WalletEntriesQuery = z.infer<typeof walletEntriesQuerySchema>

/**
 * One entry of the player's ledger: a signed amount on their wallet or transit account. The other
 * side of the movement, a system account or the player's other account, is not shown.
 */
export const walletEntrySchema = z.strictObject({
  /** Id of the entry, increasing with insertion. */
  id: z.int().positive(),
  /** Entries written together for one cause share it. */
  transaction_id: entityIdSchema,
  account: walletAccountSchema,
  kind: ledgerEntryKindSchema,
  tag: ledgerEntryTagSchema,
  /** Positive when credits reached the account, negative when they left it. Never zero. */
  amount_credits: z.int().refine((amount) => amount !== 0, 'An entry amount is never zero'),
  effective_at: isoDateTimeSchema,
})

export type WalletEntry = z.infer<typeof walletEntrySchema>

/** `GET /v1/wallet/entries` body: newest first, with the cursor of the next page or `null`. */
export const walletEntriesResponseSchema = z.strictObject({
  entries: z.array(walletEntrySchema),
  next_cursor: z.string().nullable(),
})

export type WalletEntriesResponse = z.infer<typeof walletEntriesResponseSchema>

/** The player has no wallet: they were created before the ledger existed (roadmap section 3.8). */
export const walletNotFoundErrorSchema = apiErrorSchema(['wallet_not_found'])

export const walletRoutes = {
  getWallet: {
    method: 'GET',
    path: '/v1/wallet',
    summary: "Return the current player's balance and credits in transit.",
    responses: {
      200: walletResponseSchema,
      401: unauthorizedErrorSchema,
      404: walletNotFoundErrorSchema,
    },
  },
  listEntries: {
    method: 'GET',
    path: '/v1/wallet/entries',
    summary: "Page through the current player's ledger entries, newest first.",
    query: walletEntriesQuerySchema,
    responses: {
      200: walletEntriesResponseSchema,
      400: invalidPayloadErrorSchema,
      401: unauthorizedErrorSchema,
      404: walletNotFoundErrorSchema,
    },
  },
} as const satisfies Record<string, RouteContract>
