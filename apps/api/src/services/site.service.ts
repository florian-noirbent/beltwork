import type { contactRequestSchema, ContactTopic, SiteResponse } from '@beltwork/contracts'
import { eq } from 'drizzle-orm'
import type { z } from 'zod'
import type { EmailSender } from '../application/ports/email.js'
import { players } from '../db/schema.js'
import { ApiError } from '../errors/api-error.js'
import type { AppServices } from '../types/api.js'
import { sendEmail } from './email.service.js'

type ContactMessage = z.output<typeof contactRequestSchema>

const CONTACT_TOPIC_NAMES: Record<ContactTopic, string> = {
  question: 'Question',
  bug: 'Bug',
  account: 'Account',
  purchase: 'Purchase',
  report: 'Report',
  privacy: 'Privacy',
  other: 'Other',
}

export function readSite({ env, email }: Pick<AppServices, 'env' | 'email'>): SiteResponse {
  return {
    publisher: {
      name: env.LEGAL_NAME ?? null,
      address: env.LEGAL_ADDRESS ?? null,
      phone: env.LEGAL_PHONE ?? null,
      email: env.LEGAL_EMAIL ?? null,
      registration: env.LEGAL_REGISTRATION ?? null,
      vat_number: env.LEGAL_VAT_NUMBER ?? null,
      host: env.LEGAL_HOST ?? null,
      mediator: env.LEGAL_MEDIATOR ?? null,
    },
    email_available: email !== null,
  }
}

/** `playerId` is `null` for a visitor who is not signed in. */
export async function sendContactMessage(
  services: AppServices,
  message: ContactMessage,
  playerId: string | null,
): Promise<void> {
  if (isFromRobot(message)) {
    return
  }
  const { publisherAddress } = requireEmail(services)
  const topic = CONTACT_TOPIC_NAMES[message.topic]
  await sendEmail(services, 'contact', {
    to: publisherAddress,
    replyTo: message.email,
    subject: `[Beltwork] Contact: ${topic}`,
    text: [
      `Topic: ${topic}`,
      `Player: ${await describePlayer(services, playerId)}`,
      `Email: ${message.email}`,
      `Name: ${oneLine(message.name)}`,
      '',
      message.message,
    ].join('\n'),
  })
}

function isFromRobot({ website }: { website?: string }): boolean {
  return website !== undefined && website !== ''
}

function requireEmail({ email }: Pick<AppServices, 'email'>): EmailSender {
  if (email === null) {
    throw new ApiError('email_unavailable')
  }
  return email
}

async function describePlayer(
  services: Pick<AppServices, 'db'>,
  playerId: string | null,
): Promise<string> {
  if (playerId === null) {
    return 'not signed in'
  }
  const [player] = await services.db
    .select({ displayName: players.displayName })
    .from(players)
    .where(eq(players.id, playerId))
  return `${playerId} (${oneLine(player?.displayName)})`
}

/** So that a name cannot pass for another line of the email. */
function oneLine(text: string | undefined): string {
  return text === undefined ? '-' : text.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ')
}
