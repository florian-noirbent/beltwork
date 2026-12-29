import { z } from 'zod'
import { CHAT_REPORT_REASONS, chatMessageIdSchema } from './chat.js'
import { isoDateTimeSchema } from './common.js'
import { apiErrorSchema, invalidPayloadErrorSchema, rateLimitedErrorSchema } from './errors.js'
import type { RouteContract } from './route.js'

/** Days that the publisher can choose from. `null` lasts until the publisher ends it. */
export const CHAT_SUSPENSION_DAYS = [1, 7, 30, null] as const

export type ChatSuspensionDays = (typeof CHAT_SUSPENSION_DAYS)[number]

/** The secret of the link in the email about a report. Who holds it acts as the publisher. */
const reportTokenSchema = z.string().min(1).max(200)

const chatReportViewRequestSchema = z.strictObject({ token: reportTokenSchema })

const chatReportViewSchema = z.strictObject({
  message: z.strictObject({
    id: chatMessageIdSchema,
    author_name: z.string(),
    body: z.string(),
    sent_at: isoDateTimeSchema,
    /** Whether players no longer see it: the publisher removed it, or it was too old. */
    is_removed: z.boolean(),
  }),
  /** One per player who reported the message, the first one first. */
  reasons: z.array(z.enum(CHAT_REPORT_REASONS)),
  /** The messages of a deleted author can be removed, but there is nobody left to suspend. */
  is_author_deleted: z.boolean(),
  /** `null` while the author may post. */
  suspension: z.strictObject({ until: isoDateTimeSchema.nullable() }).nullable(),
})

export type ChatReportView = z.infer<typeof chatReportViewSchema>

/** `suspend` replaces a running suspension and removes the reported message too. */
const chatDecisionSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('remove_message'), token: reportTokenSchema }),
  z.strictObject({ action: z.literal('remove_all_messages'), token: reportTokenSchema }),
  z.strictObject({
    action: z.literal('suspend'),
    token: reportTokenSchema,
    days: z.literal(CHAT_SUSPENSION_DAYS),
  }),
  z.strictObject({ action: z.literal('lift_suspension'), token: reportTokenSchema }),
])

type WithoutToken<Decision> = Decision extends unknown ? Omit<Decision, 'token'> : never

export type ChatDecision = WithoutToken<z.infer<typeof chatDecisionSchema>>

const chatReportResponses = {
  200: chatReportViewSchema,
  400: invalidPayloadErrorSchema,
  404: apiErrorSchema(['chat_report_not_found']),
  429: rateLimitedErrorSchema,
} as const

/** For the publisher. The token in the body stands for a session. */
export const chatModerationRoutes = {
  viewReport: {
    method: 'POST',
    path: '/v1/chat/moderation/report',
    summary: 'Read a reported message, with the token of the email. Changes nothing.',
    body: chatReportViewRequestSchema,
    rateLimit: 'write',
    responses: chatReportResponses,
  },
  decide: {
    method: 'POST',
    path: '/v1/chat/moderation/decision',
    summary: 'Remove messages, or stop their author from posting, with the token of the email.',
    body: chatDecisionSchema,
    rateLimit: 'write',
    responses: chatReportResponses,
  },
} as const satisfies Record<string, RouteContract>
