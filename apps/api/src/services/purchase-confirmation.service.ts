import { and, eq, isNotNull } from 'drizzle-orm'
import { formatJournalResourceList } from '../application/catalog-names.js'
import { playerIdentities, players, type purchases } from '../db/schema.js'
import { isApiError } from '../errors/api-error.js'
import type { AppServices } from '../types/api.js'
import { sendEmail, webAppUrl } from './email.service.js'

type PaidPurchase = Pick<
  typeof purchases.$inferSelect,
  | 'playerId'
  | 'productId'
  | 'productName'
  | 'credits'
  | 'resources'
  | 'amountCents'
  | 'currency'
  | 'deliveryRequestedAt'
> & { readonly paidAt: Date }

/**
 * Tells the buyer what they bought and what they agreed to before the payment (ADR-0016, section
 * 8). The purchase stands when the email cannot be sent, which `sendEmail` logs.
 */
export async function sendPurchaseConfirmation(
  services: AppServices,
  purchase: PaidPurchase,
): Promise<void> {
  const to = await readBuyerEmail(services, purchase.playerId)
  if (to === null) {
    return
  }
  try {
    await sendEmail(services, 'purchase_confirmation', {
      to,
      replyTo: services.email?.publisherAddress,
      subject: `Beltwork: your purchase of ${purchase.productName}`,
      text: confirmationText(services, purchase),
    })
  } catch (error) {
    if (!isApiError(error)) {
      throw error
    }
  }
}

async function readBuyerEmail(
  services: Pick<AppServices, 'db'>,
  playerId: string | null,
): Promise<string | null> {
  if (playerId === null) {
    return null
  }
  const [player] = await services.db
    .select({ email: players.email, linkedEmail: playerIdentities.email })
    .from(players)
    .leftJoin(
      playerIdentities,
      and(eq(playerIdentities.playerId, players.id), isNotNull(playerIdentities.email)),
    )
    .where(eq(players.id, playerId))
    .limit(1)
  return player?.email ?? player?.linkedEmail ?? null
}

function confirmationText(services: AppServices, purchase: PaidPurchase): string {
  const { env, catalog } = services
  const url = webAppUrl(services)
  const askedForDelivery = purchase.deliveryRequestedAt !== null
  const withdrawal =
    'In the EU and the UK, you can withdraw within 14 days from now: reply to this email.'
  const isVip = purchase.productId === catalog.config.shop.vip.id
  const price = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: purchase.currency,
  }).format(purchase.amountCents / 100)
  const contents = [
    ...(purchase.credits > 0 ? [`${purchase.credits.toLocaleString('en-US')} credits`] : []),
    formatJournalResourceList(
      catalog,
      purchase.resources.map((line) => [line.resource_key, line.amount] as const),
    ),
  ]
    .filter((part) => part !== '')
    .join(', ')
  const seller = [env.LEGAL_NAME, env.LEGAL_EMAIL].filter((value) => value !== undefined)

  return [
    'Thank you for your purchase in Beltwork.',
    '',
    `Product: ${purchase.productName}`,
    ...(contents === '' ? [] : [`Contents: ${contents}`]),
    `Price: ${price}${isVip ? ' per month' : ''}, taxes included`,
    `Paid: ${purchase.paidAt.toISOString().slice(0, 19).replace('T', ' ')} UTC`,
    ...(seller.length === 0 ? [] : [`Seller: ${seller.join(', ')}`]),
    '',
    ...(isVip
      ? [
          ...(askedForDelivery ? ['Before you paid, you asked us to start VIP right away.'] : []),
          'It renews every month until you cancel it in the store of the game.',
          `${withdrawal} You then pay only for the days you had VIP.`,
        ]
      : askedForDelivery
        ? [
            'Before you paid, you asked us to deliver it right away and agreed that you then lose your right to withdraw within 14 days. It is now in your station.',
          ]
        : ['It is now in your station.', withdrawal]),
    '',
    'The terms of sale, with your rights if something is wrong:',
    `${url}/legal/sales`,
  ].join('\n')
}
