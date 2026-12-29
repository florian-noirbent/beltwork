import { z } from 'zod'
import { apiErrorSchema, invalidPayloadErrorSchema, rateLimitedErrorSchema } from './errors.js'
import type { RouteContract } from './route.js'

const publisherFieldSchema = z.string().min(1).nullable()

/**
 * Who runs the game and sells in its store. The values are settings of the server.
 * `null` is one that is not set yet, which the legal pages show as missing.
 */
export const sitePublisherSchema = z.strictObject({
  name: publisherFieldSchema,
  /** The postal address, on one line. */
  address: publisherFieldSchema,
  phone: publisherFieldSchema,
  email: publisherFieldSchema,
  /** The company number, SIREN in France. */
  registration: publisherFieldSchema,
  vat_number: publisherFieldSchema,
  /** The name, address and phone number of the company that hosts the server. */
  host: publisherFieldSchema,
  /** The name, address and website of the consumer mediator. Without it no page mentions one. */
  mediator: publisherFieldSchema,
})

export type SitePublisher = z.infer<typeof sitePublisherSchema>

export const siteResponseSchema = z.strictObject({
  publisher: sitePublisherSchema,
  /** Whether the server can send emails. Without it, the forms and the password reset are off. */
  email_available: z.boolean(),
})

export type SiteResponse = z.infer<typeof siteResponseSchema>

export const CONTACT_TOPICS = [
  'question',
  'bug',
  'account',
  'purchase',
  'report',
  'privacy',
  'other',
] as const

export type ContactTopic = (typeof CONTACT_TOPICS)[number]

export const CONTACT_MESSAGE_MAX_LENGTH = 4000

export const contactRequestSchema = z.object({
  topic: z.enum(CONTACT_TOPICS),
  name: z.string().trim().min(1).max(100).optional(),
  email: z.string().trim().max(254).pipe(z.email()),
  message: z.string().trim().min(1).max(CONTACT_MESSAGE_MAX_LENGTH),
  /** A field that people do not see. A message that fills it in is dropped without an error. */
  website: z.string().max(500).optional(),
})

export type ContactRequest = z.input<typeof contactRequestSchema>

const okResponseSchema = z.strictObject({ ok: z.literal(true) })

const emailUnavailableErrorSchema = apiErrorSchema(['email_unavailable'])

export const siteRoutes = {
  getSite: {
    method: 'GET',
    path: '/v1/site',
    summary: 'Who publishes the game, and whether the contact form works.',
    responses: {
      200: siteResponseSchema,
    },
  },
  sendContactMessage: {
    method: 'POST',
    path: '/v1/site/contact',
    summary: 'Email a message of a visitor to the publisher.',
    rateLimit: 'email',
    body: contactRequestSchema,
    responses: {
      200: okResponseSchema,
      400: invalidPayloadErrorSchema,
      429: rateLimitedErrorSchema,
      503: emailUnavailableErrorSchema,
    },
  },
} as const satisfies Record<string, RouteContract>
