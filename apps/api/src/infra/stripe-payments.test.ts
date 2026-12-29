import Stripe from 'stripe'
import { describe, expect, it } from 'vitest'
import { InvalidPaymentEventError } from '../application/ports/payments.js'
import { parseEnv } from '../env-schema.js'
import { createPaymentProvider, StripePayments } from './stripe-payments.js'

const WEBHOOK_SECRET = 'whsec_test'
const SESSION = {
  id: 'cs_1',
  object: 'checkout.session',
  status: 'complete',
  payment_status: 'paid',
  payment_intent: 'pi_1',
  subscription: null,
}

const ORDER = {
  purchaseId: 'purchase-1',
  productId: 'starter_pack',
  billing: 'once',
  amountCents: 300,
  currency: 'usd',
  expiresAt: new Date('2026-03-11T18:35:00.500Z'),
} as const

type SentRequest = { path: string; form: URLSearchParams; headers: Headers }

/** Stripe's API, which answers by path, and any other request with one session. */
function stripeAnswering(
  session: Record<string, unknown>,
  byPath: Readonly<Record<string, Record<string, unknown>>> = {},
) {
  const requests: SentRequest[] = []
  const httpClient = Stripe.createFetchHttpClient(((url: string | URL, init?: RequestInit) => {
    const { pathname } = new URL(url)
    requests.push({
      path: pathname,
      form: new URLSearchParams(typeof init?.body === 'string' ? init.body : ''),
      headers: new Headers(init?.headers),
    })
    return Promise.resolve(Response.json(byPath[pathname] ?? session))
  }) as typeof fetch)
  const payments = new StripePayments({
    secretKey: 'sk_test_x',
    webhookSecret: WEBHOOK_SECRET,
    managedPayments: true,
    httpClient,
  })
  return { payments, requests }
}

function signedEvent(type: string, object: Record<string, unknown>) {
  const payload = JSON.stringify({ id: 'evt_1', object: 'event', type, data: { object } })
  const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET })
  return { body: Buffer.from(payload), signature }
}

function readEvent(type: string, object: Record<string, unknown>) {
  const { body, signature } = signedEvent(type, object)
  return stripeAnswering(SESSION).payments.readEvent(body, signature)
}

describe('StripePayments', () => {
  it('opens a form at the price of the deal, that never leaves the game or names the player', async () => {
    const { payments, requests } = stripeAnswering({
      ...SESSION,
      client_secret: 'cs_1_secret',
      data: [{ id: 'price_1', unit_amount: 300, currency: 'usd' }],
    })

    expect(await payments.createCheckout(ORDER)).toEqual({
      checkoutSessionId: 'cs_1',
      clientSecret: 'cs_1_secret',
    })

    const request = requests.at(-1)
    expect(request?.path).toBe('/v1/checkout/sessions')
    expect(request?.headers.get('idempotency-key')).toBe('checkout-purchase-1')
    expect(Object.fromEntries(request?.form ?? [])).toEqual({
      mode: 'payment',
      ui_mode: 'embedded_page',
      redirect_on_completion: 'never',
      'managed_payments[enabled]': 'true',
      'line_items[0][quantity]': '1',
      'line_items[0][price]': 'price_1',
      client_reference_id: 'purchase-1',
      expires_at: '1773254100',
    })
  })

  it('opens a monthly subscription that names its purchase', async () => {
    const { payments, requests } = stripeAnswering({
      ...SESSION,
      client_secret: 'cs_1_secret',
      data: [{ id: 'price_1', unit_amount: 300, currency: 'usd' }],
    })

    await payments.createCheckout({ ...ORDER, billing: 'monthly' })

    expect(Object.fromEntries(requests.at(-1)?.form ?? [])).toMatchObject({
      mode: 'subscription',
      ui_mode: 'embedded_page',
      redirect_on_completion: 'never',
      'managed_payments[enabled]': 'true',
      'subscription_data[metadata][beltwork_purchase_id]': 'purchase-1',
    })
  })

  it.each([[[]], [[{ id: 'price_1', unit_amount: 400, currency: 'usd' }]]])(
    'sells nothing when the Stripe price is missing or differs: %j',
    async (data) => {
      const { payments, requests } = stripeAnswering({ data })
      await expect(payments.createCheckout(ORDER)).rejects.toThrow(/stripe:products/)
      expect(requests).toHaveLength(1)
    },
  )

  it.each([
    [{ status: 'open', payment_status: 'unpaid', payment_intent: null }, 'open', null],
    [{ status: 'expired', payment_status: 'unpaid', payment_intent: null }, 'expired', null],
    [{ payment_status: 'unpaid' }, 'processing', 'pi_1'],
    [{ payment_intent: { id: 'pi_2' } }, 'paid', 'pi_2'],
    [{ payment_status: 'no_payment_required', payment_intent: null }, 'paid', null],
  ])('reads the state of a checkout %j', async (change, status, paymentId) => {
    const { payments } = stripeAnswering({ ...SESSION, ...change })
    expect(await payments.readCheckout('cs_1')).toEqual({
      checkoutSessionId: 'cs_1',
      status,
      paymentId,
      subscriptionId: null,
    })
  })

  it('expires an open checkout, and only reads one that is done', async () => {
    const open = stripeAnswering(
      { ...SESSION, status: 'open', payment_status: 'unpaid', payment_intent: null },
      {
        '/v1/checkout/sessions/cs_1/expire': {
          ...SESSION,
          status: 'expired',
          payment_status: 'unpaid',
          payment_intent: null,
        },
      },
    )
    expect(await open.payments.closeCheckout('cs_1')).toMatchObject({ status: 'expired' })

    const paid = stripeAnswering(SESSION)
    expect(await paid.payments.closeCheckout('cs_1')).toMatchObject({ status: 'paid' })
    expect(paid.requests.map(({ path }) => path)).toEqual(['/v1/checkout/sessions/cs_1'])
  })

  it('reads the signed events of a checkout and of a full refund', () => {
    const paid = {
      kind: 'checkout',
      checkoutSessionId: 'cs_1',
      status: 'paid',
      paymentId: 'pi_1',
      subscriptionId: null,
    }
    expect(readEvent('checkout.session.completed', SESSION)).toEqual(paid)
    expect(readEvent('checkout.session.async_payment_succeeded', SESSION)).toEqual(paid)
    expect(
      readEvent('checkout.session.async_payment_failed', { ...SESSION, payment_status: 'unpaid' }),
    ).toEqual({ ...paid, status: 'failed' })
    expect(readEvent('charge.refunded', { payment_intent: 'pi_1', refunded: true })).toEqual({
      kind: 'refund',
      paymentId: 'pi_1',
    })
    expect(readEvent('charge.refunded', { payment_intent: 'pi_1', refunded: false })).toBeNull()
    expect(readEvent('customer.created', {})).toBeNull()
  })

  it('reads the events of a subscription as a reason to read it again', () => {
    const changed = { kind: 'subscription', subscriptionId: 'sub_1' }
    const invoice = { parent: { subscription_details: { subscription: 'sub_1' } } }
    expect(readEvent('customer.subscription.updated', { id: 'sub_1' })).toEqual(changed)
    expect(readEvent('customer.subscription.deleted', { id: 'sub_1' })).toEqual(changed)
    expect(readEvent('invoice.paid', invoice)).toEqual(changed)
    expect(readEvent('invoice.payment_failed', invoice)).toEqual(changed)
    expect(readEvent('invoice.paid', { parent: null })).toBeNull()
    expect(readEvent('checkout.session.completed', { ...SESSION, subscription: 'sub_1' })).toEqual({
      kind: 'checkout',
      checkoutSessionId: 'cs_1',
      status: 'paid',
      paymentId: 'pi_1',
      subscriptionId: 'sub_1',
    })
  })

  it('refuses an event with another signature or a changed body', () => {
    const { payments } = stripeAnswering(SESSION)
    const { body, signature } = signedEvent('checkout.session.completed', SESSION)
    expect(() => payments.readEvent(body, 't=1,v1=00')).toThrow(InvalidPaymentEventError)
    expect(() => payments.readEvent(Buffer.concat([body, Buffer.from(' ')]), signature)).toThrow(
      InvalidPaymentEventError,
    )
  })
})

describe('a subscription of StripePayments', () => {
  const PERIOD_END = Date.UTC(2027, 0, 11)

  function subscriptionOf(
    changes: Record<string, unknown>,
    options: { isPaid?: boolean; isRefunded?: boolean } = {},
  ) {
    const { isPaid = true, isRefunded = false } = options
    return stripeAnswering(SESSION, {
      '/v1/subscriptions/sub_1': {
        id: 'sub_1',
        status: 'active',
        cancel_at_period_end: false,
        ended_at: null,
        cancel_at: null,
        customer: 'cus_1',
        metadata: { beltwork_purchase_id: 'purchase-1' },
        ...changes,
      },
      '/v1/invoices': {
        data: isPaid
          ? [{ id: 'in_1', lines: { data: [{ period: { end: PERIOD_END / 1000 } }] } }]
          : [],
      },
      '/v1/invoice_payments': {
        data: [
          { payment: { payment_intent: { id: 'pi_1', latest_charge: { refunded: isRefunded } } } },
        ],
      },
    }).payments
  }

  it('is paid until the end of its last paid invoice', async () => {
    expect(await subscriptionOf({}).readSubscription('sub_1')).toEqual({
      subscriptionId: 'sub_1',
      purchaseId: 'purchase-1',
      customerId: 'cus_1',
      status: 'active',
      paidUntil: new Date(PERIOD_END),
      paymentId: 'pi_1',
    })
  })

  it('has no paid time without a paid invoice or after its refund', async () => {
    expect(await subscriptionOf({}, { isPaid: false }).readSubscription('sub_1')).toMatchObject({
      paidUntil: null,
      paymentId: null,
    })
    expect(await subscriptionOf({}, { isRefunded: true }).readSubscription('sub_1')).toMatchObject({
      paidUntil: null,
      paymentId: 'pi_1',
    })
  })

  it('has no paid time left once it was cancelled at once', async () => {
    const endedAt = PERIOD_END / 1000 - 3600
    expect(
      await subscriptionOf({ status: 'canceled', ended_at: endedAt }).readSubscription('sub_1'),
    ).toMatchObject({ status: 'ended', paidUntil: new Date(endedAt * 1000) })
    expect(
      await subscriptionOf({
        status: 'canceled',
        ended_at: PERIOD_END / 1000 + 3600,
      }).readSubscription('sub_1'),
    ).toMatchObject({ status: 'ended', paidUntil: new Date(PERIOD_END) })
  })

  it.each([
    [{ cancel_at_period_end: true }, 'cancelled'],
    [{ cancel_at: PERIOD_END / 1000 }, 'cancelled'],
    [{ status: 'past_due' }, 'past_due'],
    [{ status: 'unpaid' }, 'past_due'],
    [{ status: 'canceled' }, 'ended'],
    [{ status: 'incomplete_expired' }, 'ended'],
  ])('reads the status of %j', async (changes, status) => {
    expect(await subscriptionOf(changes).readSubscription('sub_1')).toMatchObject({ status })
  })
})

describe('createPaymentProvider', () => {
  it('gives no provider without the keys', () => {
    expect(createPaymentProvider(parseEnv({}))).toBeNull()
    expect(
      createPaymentProvider(
        parseEnv({
          STRIPE_SECRET_KEY: 'sk_test_x',
          STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
        }),
      ),
    ).toBeInstanceOf(StripePayments)
  })
})
