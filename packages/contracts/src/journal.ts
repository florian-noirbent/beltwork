import { z } from 'zod'
import { entityIdSchema, isoDateTimeSchema, singleQueryValueSchema } from './common.js'
import { invalidPayloadErrorSchema, unauthorizedErrorSchema } from './errors.js'
import type { RouteContract } from './route.js'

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
  'station.factory.batch.finished.v1': { label: 'Batch finished' },
  'station.factory.blocked.v1': { label: 'Factory blocked' },
  'station.constraint.slowdown.v1': { label: 'Slowdown' },
  'station.constraint.over_capacity.v1': { label: 'Over capacity' },
  'station.constraint.supply.v1': { label: 'Supply' },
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
} as const satisfies Record<string, RouteContract>
