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
}

const ORDER = {
  purchaseId: 'purchase-1',
  dealId: 'starter_pack',
  amountCents: 300,
  currency: 'usd',
  expiresAt: new Date('2026-03-11T18:35:00.500Z'),
}

type SentRequest = { path: string; form: URLSearchParams; headers: Headers }

/** Stripe's API, which answers every request with one session. */
function stripeAnswering(session: Record<string, unknown>) {
  const requests: SentRequest[] = []
  const httpClient = Stripe.createFetchHttpClient(((url: string | URL, init?: RequestInit) => {
    requests.push({
      path: new URL(url).pathname,
      form: new URLSearchParams(typeof init?.body === 'string' ? init.body : ''),
      headers: new Headers(init?.headers),
    })
    return Promise.resolve(Response.json(session))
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
    })
  })

  it('reads the signed events of a checkout and of a full refund', () => {
    const paid = {
      kind: 'checkout',
      checkoutSessionId: 'cs_1',
      status: 'paid',
      paymentId: 'pi_1',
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

  it('refuses an event with another signature or a changed body', () => {
    const { payments } = stripeAnswering(SESSION)
    const { body, signature } = signedEvent('checkout.session.completed', SESSION)
    expect(() => payments.readEvent(body, 't=1,v1=00')).toThrow(InvalidPaymentEventError)
    expect(() => payments.readEvent(Buffer.concat([body, Buffer.from(' ')]), signature)).toThrow(
      InvalidPaymentEventError,
    )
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
