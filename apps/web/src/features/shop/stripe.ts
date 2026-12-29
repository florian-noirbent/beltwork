import type { Stripe } from '@stripe/stripe-js'
import type { ComponentType } from 'react'
import type { StripeCheckoutProps } from '../../components/shop/StripeCheckout'
import { openCheckout } from './api'
import type { ShopProduct } from './shopModels'

export type StripeForm = {
  stripe: Stripe
  clientSecret: string
  Checkout: ComponentType<StripeCheckoutProps>
}

/** Rejects without a publishable key. */
async function loadStripeForm(): Promise<Pick<StripeForm, 'stripe' | 'Checkout'>> {
  const publishableKey = import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY ?? ''
  if (publishableKey === '') {
    throw new Error('VITE_STRIPE_PUBLISHABLE_KEY is not set')
  }
  const [{ loadStripe }, { StripeCheckout }] = await Promise.all([
    import('@stripe/stripe-js/pure'),
    import('../../components/shop/StripeCheckout'),
  ])
  const stripe = await loadStripe(publishableKey)
  if (stripe === null) {
    throw new Error('Stripe.js did not load')
  }
  return { stripe, Checkout: StripeCheckout }
}

/** Downloads Stripe.js, which nothing loads before a payment, and opens a checkout. */
export async function openStripeForm(product: ShopProduct): Promise<StripeForm> {
  const [form, checkout] = await Promise.all([loadStripeForm(), openCheckout(product)])
  return { ...form, clientSecret: checkout.client_secret }
}

/** Records the buyer's consent. The answer is the same form, or a new one if the first has expired. */
export async function requestDelivery(product: ShopProduct, form: StripeForm): Promise<StripeForm> {
  const checkout = await openCheckout(product, { immediate_delivery: true })
  return { ...form, clientSecret: checkout.client_secret }
}
