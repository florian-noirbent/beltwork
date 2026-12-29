import { z } from 'zod'
import { countSchema, entityIdSchema, isoDateTimeSchema, singleQueryValueSchema } from './common.js'
import { apiErrorSchema, invalidPayloadErrorSchema, unauthorizedErrorSchema } from './errors.js'
import type { RouteContract } from './route.js'

/**
 * Copy of `PLAYER_ACCOUNT_KINDS` of `@beltwork/domain`, which this package cannot import. An API
 * test checks that they are equal.
 */
export const WALLET_ACCOUNTS = ['wallet', 'transit'] as const

/** Copy of `LEDGER_ENTRY_KINDS` of `@beltwork/domain`. */
export const LEDGER_ENTRY_KIND_VALUES = [
  'starting_grant',
  'shop_grant',
  'daily_gift',
  'hub_sale',
  'contract_reward',
  'hub_purchase',
  'commission',
  'transit_release',
] as const

/** Copy of `LEDGER_ENTRY_TAGS` of `@beltwork/domain`. */
export const LEDGER_ENTRY_TAG_VALUES = ['faucet', 'sink', 'transfer'] as const

const walletAccountSchema = z.enum(WALLET_ACCOUNTS)
const ledgerEntryKindSchema = z.enum(LEDGER_ENTRY_KIND_VALUES)
const ledgerEntryTagSchema = z.enum(LEDGER_ENTRY_TAG_VALUES)

export type WalletAccount = z.infer<typeof walletAccountSchema>
export type LedgerEntryKindValue = z.infer<typeof ledgerEntryKindSchema>

/** `in_transit_credits` is released to the wallet when the trip arrives. */
export const walletResponseSchema = z.strictObject({
  balance_credits: countSchema,
  in_transit_credits: countSchema,
})

export type WalletResponse = z.infer<typeof walletResponseSchema>

/** `cursor` is the opaque `next_cursor` of a previous page. */
export const walletEntriesQuerySchema = z.object({
  cursor: singleQueryValueSchema.optional(),
})

/** One side of a movement, on the wallet or the transit account. The other side is not shown. */
export const walletEntrySchema = z.strictObject({
  /** Increases with insertion. */
  id: z.int().positive(),
  /** Shared by the entries written together for one cause. */
  transaction_id: entityIdSchema,
  account: walletAccountSchema,
  kind: ledgerEntryKindSchema,
  tag: ledgerEntryTagSchema,
  /** Negative when credits left the account. Never zero. */
  amount_credits: z.int().refine((amount) => amount !== 0, 'An entry amount is never zero'),
  effective_at: isoDateTimeSchema,
})

export type WalletEntry = z.infer<typeof walletEntrySchema>

/** Newest first. */
export const walletEntriesResponseSchema = z.strictObject({
  entries: z.array(walletEntrySchema),
  next_cursor: z.string().nullable(),
})

export type WalletEntriesResponse = z.infer<typeof walletEntriesResponseSchema>

/** The player was created before the ledger existed. */
const walletNotFoundErrorSchema = apiErrorSchema(['wallet_not_found'])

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
