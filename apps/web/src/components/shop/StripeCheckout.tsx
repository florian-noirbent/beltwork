import { EmbeddedCheckout, EmbeddedCheckoutProvider } from '@stripe/react-stripe-js'
import type { Stripe } from '@stripe/stripe-js'
import { useMemo } from 'react'

export type StripeCheckoutProps = {
  stripe: Stripe
  clientSecret: string
  /** Must be stable: Stripe keeps the first one. */
  onPaid: () => void
}

/** Stripe's payment form. It is loaded only when a payment starts (`openStripeForm`). */
export function StripeCheckout({ stripe, clientSecret, onPaid }: StripeCheckoutProps) {
  const options = useMemo(() => ({ clientSecret, onComplete: onPaid }), [clientSecret, onPaid])
  return (
    <EmbeddedCheckoutProvider stripe={stripe} options={options}>
      <EmbeddedCheckout />
    </EmbeddedCheckoutProvider>
  )
}
