import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { apiErrorCodeOf } from '../../api/errors'
import { productName, type ShopProduct } from '../../features/shop/shopModels'
import type { StripeForm } from '../../features/shop/stripe'
import { useShop } from '../../features/shop/useShop'
import { SALES_TERMS_PATH } from '../../features/site/sitePaths'
import { ErrorState, LoadingState } from '../feedback/StateMessages'
import { Popup } from '../popup/Popup'
import { stationButtonClassName, stationSecondaryButtonClassName } from '../styles'
import { DealContents } from './DealContents'

/** The payment of a product inside the game, then the thanks. */
export function PaymentPopup() {
  const { purchase, buy, closePurchase } = useShop()
  if (purchase === null || !purchase.isPopupOpen) {
    return null
  }
  const { product, attempt, form, isPaid, isDelivered } = purchase
  const name = productName(product)

  if (isPaid) {
    return (
      <Popup title="Thank you!" onClose={closePurchase}>
        <PurchaseThanks product={product} isDelivered={isDelivered} />
        <footer className="flex justify-end">
          <button type="button" onClick={closePurchase} className={stationButtonClassName}>
            Back to the game
          </button>
        </footer>
      </Popup>
    )
  }
  return (
    <Popup
      title={`Pay for ${name}`}
      onClose={closePurchase}
      widthClassName="max-w-xl"
      closeLabel="Close the payment form"
    >
      <PaymentForm key={attempt} form={form} onRetry={() => buy(product)} />
      <footer className="flex flex-wrap items-center justify-between gap-2">
        <p className="m-0 text-xs text-slate-300">Stripe handles the payment securely.</p>
        <button type="button" onClick={closePurchase} className={stationSecondaryButtonClassName}>
          Cancel
        </button>
      </footer>
    </Popup>
  )
}

function PurchaseThanks({ product, isDelivered }: { product: ShopProduct; isDelivered: boolean }) {
  const name = productName(product)
  return (
    <>
      <p role="status" className="m-0 text-sm text-slate-200">
        {isDelivered
          ? product.kind === 'vip'
            ? `${name} is active. Thank you for supporting the game.`
            : `${name} is in your station. Thank you for supporting the game.`
          : `Your payment went through. ${name} arrives in a moment, and you can go on playing.`}
      </p>
      {product.kind === 'deal' ? <DealContents deal={product.deal} /> : null}
    </>
  )
}

type PaymentFormProps = {
  form: Promise<StripeForm>
  onRetry: () => void
}

function PaymentForm({ form, onRetry }: PaymentFormProps) {
  const { markPaid, refresh, requireAccount } = useShop()
  const [opened, setOpened] = useState<StripeForm | null>(null)
  const [error, setError] = useState<'offer_gone' | 'failed' | null>(null)

  useEffect(() => {
    let isCancelled = false
    form.then(
      (next) => {
        if (!isCancelled) {
          setOpened(next)
        }
      },
      (failure: unknown) => {
        if (isCancelled) {
          return
        }
        const code = apiErrorCodeOf(failure)
        if (code === 'account_required') {
          requireAccount()
        } else if (code === 'deal_not_available' || code === 'vip_already_active') {
          setError('offer_gone')
          refresh()
        } else {
          setError('failed')
        }
      },
    )
    return () => {
      isCancelled = true
    }
  }, [form, refresh, requireAccount])

  if (error === 'offer_gone') {
    return <ErrorState message="This offer is no longer available." />
  }
  if (error === 'failed') {
    return <ErrorState message="The payment form could not be opened." onRetry={onRetry} />
  }
  if (opened === null) {
    return <LoadingState>Opening the payment form...</LoadingState>
  }
  return (
    <>
      <p className="m-0 text-xs text-slate-300">
        By paying, you ask to get your purchase right away and accept the{' '}
        {/* In a new tab, so that the payment form stays. */}
        <Link
          to={SALES_TERMS_PATH}
          target="_blank"
          rel="noopener"
          className="text-sky-200 underline underline-offset-2"
        >
          terms of sale<span className="sr-only"> (opens in a new tab)</span>
        </Link>
        .
      </p>
      <div className="overflow-hidden rounded-xl bg-white">
        <opened.Checkout
          stripe={opened.stripe}
          clientSecret={opened.clientSecret}
          onPaid={markPaid}
        />
      </div>
    </>
  )
}
