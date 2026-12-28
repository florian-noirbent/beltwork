import type {
  contactRequestSchema,
  ContactTopic,
  SiteResponse,
  WithdrawalProduct,
  withdrawalRequestSchema,
} from '@beltwork/contracts'
import { eq } from 'drizzle-orm'
import type { z } from 'zod'
import type { EmailSender } from '../application/ports/email.js'
import { players } from '../db/schema.js'
import { ApiError, isApiError } from '../errors/api-error.js'
import type { AppServices } from '../types/api.js'
import { sendEmail } from './email.service.js'

type ContactMessage = z.output<typeof contactRequestSchema>

type Withdrawal = z.output<typeof withdrawalRequestSchema>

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

/**
 * The withdrawal function that EU law requires of an online store. The publisher gives the money
 * back by hand.
 */
export async function requestWithdrawal(
  services: AppServices,
  withdrawal: Withdrawal,
  playerId: string | null,
): Promise<void> {
  if (isFromRobot(withdrawal)) {
    return
  }
  const { publisherAddress } = requireEmail(services)
  const receivedAt = `${services.clock.now().toISOString().slice(0, 19).replace('T', ' ')} UTC`
  const product = productName(services, withdrawal.product)
  await sendEmail(services, 'withdrawal', {
    to: publisherAddress,
    replyTo: withdrawal.email,
    subject: '[Beltwork] Withdrawal from a purchase',
    text: [
      `Received: ${receivedAt}`,
      `Product: ${product}`,
      `Player: ${await describePlayer(services, playerId)}`,
      `Email: ${withdrawal.email}`,
      `Name: ${oneLine(withdrawal.name)}`,
      '',
      withdrawal.details ?? '(no details)',
    ].join('\n'),
  })

  try {
    await sendEmail(services, 'withdrawal_receipt', {
      to: withdrawal.email,
      replyTo: publisherAddress,
      subject: 'Beltwork: we received your withdrawal',
      // Neither the name nor the details: anyone could send a stranger a text of their own.
      text: [
        'We received your statement that you withdraw from a purchase in Beltwork.',
        '',
        `Product: ${product}`,
        `Email: ${withdrawal.email}`,
        `Received: ${receivedAt}`,
        '',
        'We will write to you at this address. Keep this email as proof of your withdrawal.',
        'If it was not you, reply to this email.',
      ].join('\n'),
    })
  } catch (error) {
    // The withdrawal itself has arrived. `sendEmail` has logged the failure.
    if (!isApiError(error)) {
      throw error
    }
  }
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

function productName(services: Pick<AppServices, 'catalog'>, id: WithdrawalProduct): string {
  const { vip, deals } = services.catalog.config.shop
  return [vip, ...deals].find((product) => product.id === id)?.name ?? id
}
