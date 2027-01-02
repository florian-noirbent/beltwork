import { DEFAULT_LANGUAGE, gameTextId } from '@beltwork/contracts'
import type { I18n } from '@lingui/core'
import { and, eq, isNotNull } from 'drizzle-orm'
import { resolveResourceDisplayName } from '../application/catalog-names.js'
import { playerIdentities, players, type purchases } from '../db/schema.js'
import { isApiError } from '../errors/api-error.js'
import { translations } from '../i18n/translations.js'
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
  | 'language'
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
  const i18n = translations(purchase.language ?? DEFAULT_LANGUAGE)
  try {
    await sendEmail(services, 'purchase_confirmation', {
      to,
      replyTo: services.email?.publisherAddress,
      subject: i18n._({
        id: 'email.purchase.subject',
        message: 'Beltwork: your purchase of {product}',
        values: { product: gameText(i18n, purchase.productName) },
      }),
      text: confirmationText(services, i18n, purchase),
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

/** The names of a purchase are in English. */
function gameText(i18n: I18n, text: string): string {
  return i18n._(gameTextId(text), {}, { message: text })
}

function confirmationText(services: AppServices, i18n: I18n, purchase: PaidPurchase): string {
  const { env, catalog } = services
  const url = webAppUrl(services)
  const withdrawal = i18n._({
    id: 'email.purchase.withdrawal',
    message: 'In the EU and the UK, you can withdraw within 14 days from now: reply to this email.',
  })
  const price = i18n.number(purchase.amountCents / 100, {
    style: 'currency',
    currency: purchase.currency,
  })
  const contents = [
    ...(purchase.credits > 0
      ? [
          i18n._({
            id: 'email.purchase.credits',
            message: '{credits, plural, one {# credit} other {# credits}}',
            values: { credits: purchase.credits },
          }),
        ]
      : []),
    ...purchase.resources.map(
      (line) =>
        `${gameText(i18n, resolveResourceDisplayName(catalog, line.resource_key))} x${i18n.number(line.amount)}`,
    ),
  ].join(', ')
  const seller = [env.LEGAL_NAME, env.LEGAL_EMAIL].filter((value) => value !== undefined).join(', ')

  return [
    i18n._({
      id: 'email.purchase.thanks',
      message: 'Thank you for your purchase in Beltwork.',
    }),
    '',
    i18n._({
      id: 'email.purchase.product',
      message: 'Product: {product}',
      values: { product: gameText(i18n, purchase.productName) },
    }),
    ...(contents === ''
      ? []
      : [
          i18n._({
            id: 'email.purchase.contents',
            message: 'Contents: {contents}',
            values: { contents },
          }),
        ]),
    purchase.productId === catalog.config.shop.vip.id
      ? i18n._({
          id: 'email.purchase.monthlyPrice',
          message: 'Price: {price} per month, taxes included',
          values: { price },
        })
      : i18n._({
          id: 'email.purchase.price',
          message: 'Price: {price}, taxes included',
          values: { price },
        }),
    i18n._({
      id: 'email.purchase.paid',
      message: 'Paid: {time} UTC',
      values: { time: purchase.paidAt.toISOString().slice(0, 19).replace('T', ' ') },
    }),
    ...(seller === ''
      ? []
      : [
          i18n._({
            id: 'email.purchase.seller',
            message: 'Seller: {seller}',
            values: { seller },
          }),
        ]),
    '',
    ...(purchase.productId === catalog.config.shop.vip.id
      ? vipRights(i18n, purchase, withdrawal)
      : dealRights(i18n, purchase, withdrawal)),
    '',
    i18n._({
      id: 'email.purchase.terms',
      message: 'The terms of sale, with your rights if something is wrong:',
    }),
    `${url}/legal/sales`,
  ].join('\n')
}

function vipRights(i18n: I18n, purchase: PaidPurchase, withdrawal: string): string[] {
  const paysForDays = i18n._({
    id: 'email.purchase.vipDays',
    message: 'You then pay only for the days you had VIP.',
  })
  return [
    ...(purchase.deliveryRequestedAt === null
      ? []
      : [
          i18n._({
            id: 'email.purchase.vipRightAway',
            message: 'Before you paid, you asked us to start VIP right away.',
          }),
        ]),
    i18n._({
      id: 'email.purchase.vipRenewal',
      message: 'It renews every month until you cancel it in the store of the game.',
    }),
    `${withdrawal} ${paysForDays}`,
  ]
}

function dealRights(i18n: I18n, purchase: PaidPurchase, withdrawal: string): string[] {
  return purchase.deliveryRequestedAt === null
    ? [
        i18n._({ id: 'email.purchase.delivered', message: 'It is now in your station.' }),
        withdrawal,
      ]
    : [
        i18n._({
          id: 'email.purchase.dealRightAway',
          message:
            'Before you paid, you asked us to deliver it right away and agreed that you then lose your right to withdraw within 14 days. It is now in your station.',
        }),
      ]
}
