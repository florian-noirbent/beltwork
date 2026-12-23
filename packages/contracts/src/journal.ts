import { z } from 'zod'
import { countSchema, entityIdSchema, isoDateTimeSchema, singleQueryValueSchema } from './common.js'
import {
  invalidPayloadErrorSchema,
  rateLimitedErrorSchema,
  unauthorizedErrorSchema,
} from './errors.js'
import type { RouteContract } from './route.js'
import { resourceAmountSchema } from './station.js'

/** Values of the `date_range` filter. `all` (the default) applies no time limit. */
export const JOURNAL_DATE_RANGES = ['all', '24h', '7d', '30d'] as const

/** Importance of a journal entry, from routine to needing attention. */
export const JOURNAL_IMPORTANCES = ['info', 'important', 'warning'] as const

/** What the journal registry knows about one journal event type. */
export interface JournalEventTypeDefinition {
  /**
   * Short name of the type for the player: the label of its `event_type` filter chip on the
   * journal page, and the badge of its entries on that page and in the shell banners.
   */
  readonly label: string
}

/**
 * The journal event type registry: every event type that the API writes to the player's journal,
 * with its definition, in the order of the journal page's filter chips. `JOURNAL_EVENT_TYPES`, the
 * values of the `event_type` filter (`journalEventTypeSchema`), the type of a journal row the API
 * writes and the web client's labels all come from it, so a new event type is one entry here and
 * the mapping that writes it in the API.
 *
 * - `station.building.construction.completed.v1`: a building finished its construction.
 * - `station.building.upgrade.finalize.v1`: a building finished an upgrade.
 * - `station.mining.rig.arrived.v1` and `station.mining.rig.returned.v1`: a mining rig reached its
 *   asteroid, or came home with its cargo.
 * - `station.trade.trip.committed.v1`: the player committed a trip to a hub, and a freighter left.
 * - `station.trade.trip.arrived.v1` and `station.trade.trip.returned.v1`: a freighter reached its
 *   hub, or came home with the goods it bought.
 * - `station.contract.delivery.committed.v1`: the player committed a delivery trip to the week's
 *   cycler, and a freighter left with the goods.
 * - `station.contract.reward.received.v1`: a freighter met the cycler, and the reward of its
 *   deliveries moved to the wallet.
 * - `station.contract.delivery.returned.v1`: a freighter came home empty from the cycler.
 * - `station.inventory.discarded.v1`: the player threw goods of the inventory away.
 * - `station.factory.batch.finished.v1`: a factory job in batch mode ran its last cycle.
 * - `station.factory.blocked.v1`: a factory job became blocked, or its blocked reason changed (a
 *   `warning`), and the summary of the waits of a job that blocked again and again, once it has
 *   not waited for the hold of the domain's `STATION_CONDITION_HOLD_MS` (an `info` entry).
 * - `station.constraint.slowdown.v1`: the station began to run its factories below full speed (a
 *   `warning`), and its factories are no longer slowed down (an `info` entry).
 * - `station.constraint.over_capacity.v1`: storage went over capacity (a `warning`), and it is
 *   back within it (an `info` entry).
 * - `station.constraint.supply.v1`: a resource that the station burns, such as water, ran out (a
 *   `warning`), and it is back (an `info` entry).
 * - `station.relocated.v1`: the player came back after their station was hidden for inactivity, and
 *   it stands at a new position because its place was no longer valid (a `warning`, so that the
 *   "While you were away" summary shows it).
 *
 * A constraint or a factory block that comes back within the hold writes no new entry, so a
 * condition that comes and goes with the cycles is summarised, not listed cycle by cycle (roadmap
 * item `P4-07`).
 */
export const JOURNAL_EVENT_TYPE_REGISTRY = {
  'station.building.construction.completed.v1': { label: 'Construction' },
  'station.building.upgrade.finalize.v1': { label: 'Upgrade' },
  'station.mining.rig.arrived.v1': { label: 'Mining' },
  'station.mining.rig.returned.v1': { label: 'Return' },
  'station.trade.trip.committed.v1': { label: 'Trade launch' },
  'station.trade.trip.arrived.v1': { label: 'Trade arrival' },
  'station.trade.trip.returned.v1': { label: 'Trade return' },
  'station.contract.delivery.committed.v1': { label: 'Delivery launch' },
  'station.contract.reward.received.v1': { label: 'Contract reward' },
  'station.contract.delivery.returned.v1': { label: 'Delivery return' },
  'station.inventory.discarded.v1': { label: 'Discard' },
  'station.factory.batch.finished.v1': { label: 'Batch finished' },
  'station.factory.blocked.v1': { label: 'Factory blocked' },
  'station.constraint.slowdown.v1': { label: 'Slowdown' },
  'station.constraint.over_capacity.v1': { label: 'Over capacity' },
  'station.constraint.supply.v1': { label: 'Supply' },
  'station.relocated.v1': { label: 'Relocation' },
} as const satisfies Readonly<Record<string, JournalEventTypeDefinition>>

/** An event type of the journal registry. */
export type JournalEventType = keyof typeof JOURNAL_EVENT_TYPE_REGISTRY

/**
 * Every event type of `JOURNAL_EVENT_TYPE_REGISTRY`, in its order: the values of the `event_type`
 * filter. The keys of the registry are strings that are not array indices, so `Object.keys` keeps
 * the order in which they are written.
 */
export const JOURNAL_EVENT_TYPES = Object.keys(
  JOURNAL_EVENT_TYPE_REGISTRY,
) as readonly JournalEventType[]

export const journalDateRangeSchema = z.enum(JOURNAL_DATE_RANGES)
export const journalImportanceSchema = z.enum(JOURNAL_IMPORTANCES)
export const journalEventTypeSchema = z.enum(JOURNAL_EVENT_TYPES)

export type JournalDateRange = z.infer<typeof journalDateRangeSchema>
export type JournalImportance = z.infer<typeof journalImportanceSchema>

/**
 * A comma-separated list, such as `info,warning`. Tokens are trimmed and de-duplicated in order,
 * and an empty token (`info,,warning`, or an empty value) is rejected.
 */
const commaSeparatedTokensSchema = z.string().transform((rawValue, context) => {
  const tokens = rawValue.split(',').map((token) => token.trim())
  if (tokens.some((token) => token.length === 0)) {
    context.addIssue({ code: 'custom', path: [], message: 'Invalid comma-separated values' })
    return z.NEVER
  }

  return [...new Set(tokens)]
})

/**
 * Query string parameter holding a comma-separated list of values of `itemSchema`.
 *
 * @param itemSchema Schema of one value.
 * @returns Schema that turns the raw parameter into an array of parsed values.
 */
function commaSeparatedListSchema<Item extends z.ZodType<unknown, string>>(itemSchema: Item) {
  return singleQueryValueSchema.pipe(commaSeparatedTokensSchema).pipe(z.array(itemSchema))
}

/**
 * `GET /v1/journal/events` query string. Every parameter is optional, and each may be given at
 * most once. `importance` and `event_type` are comma-separated lists. `cursor` is the opaque
 * `next_cursor` of a previous page; the route answers `400 invalid_payload` when it cannot be
 * decoded.
 */
export const journalEventsQuerySchema = z.object({
  date_range: singleQueryValueSchema.pipe(journalDateRangeSchema).optional(),
  importance: commaSeparatedListSchema(journalImportanceSchema).optional(),
  event_type: commaSeparatedListSchema(journalEventTypeSchema).optional(),
  cursor: singleQueryValueSchema.optional(),
})

export type JournalEventsQuery = z.infer<typeof journalEventsQuerySchema>

/**
 * One player-facing journal entry. `event_type` is a plain string, as the API has always typed
 * it (the column is free text); every entry written today uses a type of `JOURNAL_EVENT_TYPE_REGISTRY`.
 */
export const journalEventSchema = z.strictObject({
  id: entityIdSchema,
  event_type: z.string(),
  importance: journalImportanceSchema,
  description: z.string(),
  occurred_at: isoDateTimeSchema,
})

export type JournalEvent = z.infer<typeof journalEventSchema>

/** `GET /v1/journal/events` body: newest first, with the cursor of the next page or `null`. */
export const journalEventsResponseSchema = z.strictObject({
  events: z.array(journalEventSchema),
  next_cursor: z.string().nullable(),
})

export type JournalEventsResponse = z.infer<typeof journalEventsResponseSchema>

/** How many of the newest warnings an away summary lists (`warnings.latest`). */
export const AWAY_SUMMARY_WARNING_LIMIT = 5

/**
 * The final result of one delivery contract that the player delivered to and whose week closed
 * during the absence, read from the contract rows, not from the journal: a contract's close writes
 * nothing to a station's journal.
 */
export const awayContractResultSchema = z.strictObject({
  contract_id: entityIdSchema,
  /** The issuing hub. */
  hub_id: z.string(),
  /** The resource requested. */
  resource_id: z.string(),
  /** The `closes_at` of the contract's week. */
  closed_at: isoDateTimeSchema,
  demand_units: z.int().positive(),
  /** Units every player delivered, final once the week closed. */
  committed_units: countSchema,
  /** Whether the deliveries reached the demand. */
  filled: z.boolean(),
  reward_per_unit_credits: countSchema,
  /** Units this player delivered. */
  own_units: z.int().positive(),
  /** What this player's deliveries earned: `own_units` times `reward_per_unit_credits`. */
  own_reward_credits: countSchema,
  /** The player's place on the contract's leaderboard, 1 for the first. */
  rank: z.int().positive(),
  /** Number of players on the leaderboard. */
  total_contributors: z.int().positive(),
})

export type AwayContractResult = z.infer<typeof awayContractResultSchema>

/**
 * What happened to the player's station during an absence (roadmap item `P8-02`): the journal
 * entries dated after `since` and at or before `until`, added up, and the contracts of section
 * `contracts`. Every list is sorted by its key, and an empty list means nothing of that kind.
 */
export const awaySummarySchema = z.strictObject({
  /** The player's last connection before the absence. */
  since: isoDateTimeSchema,
  /** The instant the summary was read, up to which the station was settled. */
  until: isoDateTimeSchema,
  /** Journal entries in the period, of every type. */
  entry_count: countSchema,
  /** Units the mining rigs that came home brought back, per resource. */
  resources_mined: z.array(resourceAmountSchema),
  /** Buildings whose construction (level 1) or upgrade finished, with the level reached. */
  buildings_completed: z.array(
    z.strictObject({ building_type: z.string(), level: z.int().positive() }),
  ),
  /** Factory batches that finished, per blueprint: how many batches and their cycles in all. */
  factory_batches: z.array(
    z.strictObject({
      blueprint_id: z.string(),
      batches: z.int().positive(),
      cycles: countSchema,
    }),
  ),
  /** Freighter trips to the hubs. */
  hub_trips: z.strictObject({
    /** Freighters that reached their hub. */
    arrivals: countSchema,
    /** Sale proceeds that moved from transit to the wallet at those arrivals. */
    proceeds_credits: countSchema,
    /** Goods bought at a hub that entered the inventory with the freighters that came home. */
    goods_received: z.array(resourceAmountSchema),
  }),
  /** Freighter trips to the Aldrin Cycler. */
  deliveries: z.strictObject({
    /** Freighters that met the cycler. */
    meetings: countSchema,
    /** Contract rewards that moved from transit to the wallet at those meetings. */
    reward_credits: countSchema,
    /** Goods those freighters delivered, per resource. */
    goods_delivered: z.array(resourceAmountSchema),
  }),
  /** The `warning` entries of the period. */
  warnings: z.strictObject({
    count: countSchema,
    /** The newest ones, newest first, at most `AWAY_SUMMARY_WARNING_LIMIT`. */
    latest: z.array(journalEventSchema),
  }),
  /** Contracts the player delivered to whose week closed after `since` and at or before `until`. */
  contracts: z.array(awayContractResultSchema),
})

export type AwaySummary = z.infer<typeof awaySummarySchema>

/** `GET /v1/journal/away-summary` body: the waiting summary, or `null` when none is waiting. */
export const awaySummaryResponseSchema = z.strictObject({
  summary: awaySummarySchema.nullable(),
})

export type AwaySummaryResponse = z.infer<typeof awaySummaryResponseSchema>

/**
 * `POST /v1/journal/away-summary/seen` body: the `since` of the summary the client showed, so that
 * a late request cannot clear a newer absence.
 */
export const awaySummarySeenRequestSchema = z.strictObject({
  since: isoDateTimeSchema,
})

export type AwaySummarySeenRequest = z.infer<typeof awaySummarySeenRequestSchema>

/**
 * `POST /v1/journal/away-summary/seen` body: `cleared` is `true` when the summary of that `since`
 * was waiting and is now cleared, and `false` when none was waiting or it covers another absence.
 */
export const awaySummarySeenResponseSchema = z.strictObject({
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
