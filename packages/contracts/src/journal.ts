import { z } from 'zod'
import { countSchema, entityIdSchema, isoDateTimeSchema, singleQueryValueSchema } from './common.js'
import {
  invalidPayloadErrorSchema,
  rateLimitedErrorSchema,
  unauthorizedErrorSchema,
} from './errors.js'
import type { RouteContract } from './route.js'
import { resourceAmountSchema } from './station.js'

/** `all` is the default. */
const JOURNAL_DATE_RANGES = ['all', '24h', '7d', '30d'] as const

const JOURNAL_IMPORTANCES = ['info', 'important', 'warning'] as const

interface JournalEventTypeDefinition {
  /** Shown to the player: the filter chip on the journal page and the badge of an entry. */
  readonly label: string
}

/**
 * Every event type the API writes to the journal, in the order of the filter chips. The
 * `event_type` filter, the type of a journal row and the web client's labels all come from it.
 */
export const JOURNAL_EVENT_TYPE_REGISTRY = {
  'station.building.construction.completed.v1': { label: 'Construction' },
  'station.building.upgrade.finalize.v1': { label: 'Upgrade' },
  'station.mining.rig.arrived.v1': { label: 'Mining' },
  'station.mining.rig.returned.v1': { label: 'Return' },
  'station.mining.trip.dropped.v1': { label: 'Trip dropped' },
  'station.trade.trip.committed.v1': { label: 'Trade launch' },
  'station.trade.trip.arrived.v1': { label: 'Trade arrival' },
  'station.trade.trip.returned.v1': { label: 'Trade return' },
  'station.contract.delivery.committed.v1': { label: 'Delivery launch' },
  'station.contract.reward.received.v1': { label: 'Contract reward' },
  'station.contract.delivery.returned.v1': { label: 'Delivery return' },
  'station.help.sent.v1': { label: 'Help sent' },
  'station.help.answered.v1': { label: 'Help on its way' },
  'station.help.returned.v1': { label: 'Help return' },
  'station.help.received.v1': { label: 'Help received' },
  'station.inventory.discarded.v1': { label: 'Discard' },
  'station.factory.first_cycle.finished.v1': { label: 'Production' },
  'station.factory.batch.finished.v1': { label: 'Batch finished' },
  'station.factory.blocked.v1': { label: 'Factory blocked' },
  'station.constraint.slowdown.v1': { label: 'Slowdown' },
  'station.constraint.over_capacity.v1': { label: 'Over capacity' },
  'station.constraint.supply.v1': { label: 'Supply' },
  'shop.purchase.received.v1': { label: 'Store purchase' },
  'shop.gift.received.v1': { label: 'Daily gift' },
  'station.vip.started.v1': { label: 'VIP start' },
  'station.vip.ended.v1': { label: 'VIP end' },
  'station.drift.arrived.v1': { label: 'Drift' },
  'station.relocated.v1': { label: 'Relocation' },
} as const satisfies Readonly<Record<string, JournalEventTypeDefinition>>

export type JournalEventType = keyof typeof JOURNAL_EVENT_TYPE_REGISTRY

/** `Object.keys` keeps the order, since no key is an array index. */
export const JOURNAL_EVENT_TYPES = Object.keys(
  JOURNAL_EVENT_TYPE_REGISTRY,
) as readonly JournalEventType[]

const journalDateRangeSchema = z.enum(JOURNAL_DATE_RANGES)
const journalImportanceSchema = z.enum(JOURNAL_IMPORTANCES)
export const journalEventTypeSchema = z.enum(JOURNAL_EVENT_TYPES)

export type JournalDateRange = z.infer<typeof journalDateRangeSchema>
export type JournalImportance = z.infer<typeof journalImportanceSchema>

/** Tokens are trimmed and de-duplicated in order. An empty token is refused. */
const commaSeparatedTokensSchema = z.string().transform((rawValue, context) => {
  const tokens = rawValue.split(',').map((token) => token.trim())
  if (tokens.some((token) => token.length === 0)) {
    context.addIssue({ code: 'custom', path: [], message: 'Invalid comma-separated values' })
    return z.NEVER
  }

  return [...new Set(tokens)]
})

function commaSeparatedListSchema<Item extends z.ZodType<unknown, string>>(itemSchema: Item) {
  return singleQueryValueSchema.pipe(commaSeparatedTokensSchema).pipe(z.array(itemSchema))
}

/**
 * `importance` and `event_type` are comma-separated lists. `cursor` is the opaque `next_cursor` of
 * a previous page.
 */
export const journalEventsQuerySchema = z.object({
  date_range: singleQueryValueSchema.pipe(journalDateRangeSchema).optional(),
  importance: commaSeparatedListSchema(journalImportanceSchema).optional(),
  event_type: commaSeparatedListSchema(journalEventTypeSchema).optional(),
  cursor: singleQueryValueSchema.optional(),
})

/** `event_type` is a plain string, since the column is free text. */
export const journalEventSchema = z.strictObject({
  id: entityIdSchema,
  event_type: z.string(),
  importance: journalImportanceSchema,
  description: z.string(),
  occurred_at: isoDateTimeSchema,
})

export type JournalEvent = z.infer<typeof journalEventSchema>

/** Newest first. */
export const journalEventsResponseSchema = z.strictObject({
  events: z.array(journalEventSchema),
  next_cursor: z.string().nullable(),
})

export type JournalEventsResponse = z.infer<typeof journalEventsResponseSchema>

/** The most entries in `warnings.latest`. */
export const AWAY_SUMMARY_WARNING_LIMIT = 5

/** Read from the contract rows: the close of a contract writes nothing to the journal. */
const awayContractResultSchema = z.strictObject({
  contract_id: entityIdSchema,
  hub_id: z.string(),
  resource_id: z.string(),
  closed_at: isoDateTimeSchema,
  demand_units: z.int().positive(),
  /** By every player, final once the week closed. */
  committed_units: countSchema,
  /** The deliveries reached the demand. */
  filled: z.boolean(),
  reward_per_unit_credits: countSchema,
  own_units: z.int().positive(),
  /** `own_units` times `reward_per_unit_credits`. */
  own_reward_credits: countSchema,
  rank: z.int().positive(),
  total_contributors: z.int().positive(),
  /** For a place at the top of the board, on top of a point per unit. */
  reputation_bonus: countSchema,
})

export type AwayContractResult = z.infer<typeof awayContractResultSchema>

/**
 * The journal entries after `since` and up to `until`, added up. Every list is sorted by its key.
 */
const awaySummarySchema = z.strictObject({
  /** The last connection before the absence. */
  since: isoDateTimeSchema,
  /** The instant up to which the station was settled. */
  until: isoDateTimeSchema,
  /** Of every type. */
  entry_count: countSchema,
  resources_mined: z.array(resourceAmountSchema),
  /** Constructions (level 1) and upgrades, with the level reached. */
  buildings_completed: z.array(
    z.strictObject({ building_type: z.string(), level: z.int().positive() }),
  ),
  /** The batches and their cycles, per blueprint. */
  factory_batches: z.array(
    z.strictObject({
      blueprint_id: z.string(),
      batches: z.int().positive(),
      cycles: countSchema,
    }),
  ),
  hub_trips: z.strictObject({
    arrivals: countSchema,
    /** Moved from transit to the wallet at those arrivals. */
    proceeds_credits: countSchema,
    /** From the freighters that came home. */
    goods_received: z.array(resourceAmountSchema),
  }),
  /** Trips to the Aldrin Cycler. */
  deliveries: z.strictObject({
    meetings: countSchema,
    reward_credits: countSchema,
    goods_delivered: z.array(resourceAmountSchema),
  }),
  /** In the help crates of other players. */
  help_received: z.array(resourceAmountSchema),
  warnings: z.strictObject({
    count: countSchema,
    /** Newest first, at most `AWAY_SUMMARY_WARNING_LIMIT`. */
    latest: z.array(journalEventSchema),
  }),
  /** Contracts the player delivered to whose week closed in the period. */
  contracts: z.array(awayContractResultSchema),
})

export type AwaySummary = z.infer<typeof awaySummarySchema>

/** `null` when no summary is waiting. */
const awaySummaryResponseSchema = z.strictObject({
  summary: awaySummarySchema.nullable(),
})

export type AwaySummaryResponse = z.infer<typeof awaySummaryResponseSchema>

/** The `since` of the summary that was shown, so a late request cannot clear a newer absence. */
const awaySummarySeenRequestSchema = z.strictObject({
  since: isoDateTimeSchema,
})

/** `cleared` is `false` when none was waiting or it covers another absence. */
const awaySummarySeenResponseSchema = z.strictObject({
  cleared: z.boolean(),
})

export type AwaySummarySeenResponse = z.infer<typeof awaySummarySeenResponseSchema>

export const journalRoutes = {
  listEvents: {
    method: 'GET',
    path: '/v1/journal/events',
    summary: "Page through the current player's journal, newest first, with optional filters.",
    query: journalEventsQuerySchema,
    responses: {
      200: journalEventsResponseSchema,
      400: invalidPayloadErrorSchema,
      401: unauthorizedErrorSchema,
    },
  },
  awaySummary: {
    method: 'GET',
    path: '/v1/journal/away-summary',
    summary:
      'Settle the station and read the "While you were away" summary waiting for the player, if any.',
    responses: {
      200: awaySummaryResponseSchema,
      401: unauthorizedErrorSchema,
    },
  },
  awaySummarySeen: {
    method: 'POST',
    path: '/v1/journal/away-summary/seen',
    summary: 'Mark the waiting "While you were away" summary as seen, so it is shown once.',
    body: awaySummarySeenRequestSchema,
    rateLimit: 'write',
    responses: {
      200: awaySummarySeenResponseSchema,
      400: invalidPayloadErrorSchema,
      401: unauthorizedErrorSchema,
      429: rateLimitedErrorSchema,
    },
  },
} as const satisfies Record<string, RouteContract>
