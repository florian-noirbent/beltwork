import { z } from 'zod'
import { entityIdSchema, isoDateTimeSchema } from './common.js'
import { invalidPayloadErrorSchema, unauthorizedErrorSchema } from './errors.js'
import type { RouteContract } from './route.js'

/** Values of the `date_range` filter. `all` (the default) applies no time limit. */
export const JOURNAL_DATE_RANGES = ['all', '24h', '7d', '30d'] as const

/** Importance of a journal entry, from routine to needing attention. */
export const JOURNAL_IMPORTANCES = ['info', 'important', 'warning'] as const

/** Event types that produce journal entries, and the values of the `event_type` filter. */
export const JOURNAL_EVENT_TYPES = [
  'station.building.upgrade.finalize.v1',
  'station.mining.rig.arrived.v1',
  'station.mining.rig.returned.v1',
] as const

export const journalDateRangeSchema = z.enum(JOURNAL_DATE_RANGES)
export const journalImportanceSchema = z.enum(JOURNAL_IMPORTANCES)
export const journalEventTypeSchema = z.enum(JOURNAL_EVENT_TYPES)

export type JournalDateRange = z.infer<typeof journalDateRangeSchema>
export type JournalImportance = z.infer<typeof journalImportanceSchema>
export type JournalEventType = z.infer<typeof journalEventTypeSchema>

/**
 * A query string parameter given once. A parameter repeated in the URL (`?a=1&a=2`) is parsed by
 * Fastify into an array and is rejected here.
 */
const singleQueryValueSchema = z.custom<string>((value) => typeof value === 'string', {
  message: 'Expected query string value',
})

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
 * it (the column is free text); every entry written today uses one of `JOURNAL_EVENT_TYPES`.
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
