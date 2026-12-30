import { useCallback, useEffect, useState } from 'react'
import { apiErrorCodeOf } from '../../api/errors'
import type { AppPurchaseOutcome } from '../../features/shop/appPurchases'
import { productName, type ShopProduct } from '../../features/shop/shopModels'
import { requestDelivery, type StripeForm } from '../../features/shop/stripe'
import { useShop } from '../../features/shop/useShop'
import { ErrorState, LoadingState } from '../feedback/StateMessages'
import { Popup } from '../popup/Popup'
import { stationButtonClassName, stationSecondaryButtonClassName } from '../styles'
import { DealContents } from './DealContents'
import { DeliveryConsent } from './DeliveryConsent'

/** The payment of a product inside the game, then the thanks. */
export function PaymentPopup() {
  const { purchase, retryPayment, closePurchase } = useShop()
  if (purchase === null || !purchase.isPopupOpen) {
    return null
  }
  const { product, attempt, payment, isPaid, isDelivered } = purchase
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
  if (payment.kind === 'app') {
    return (
      <Popup title={`Buy ${name}`} onClose={closePurchase}>
        <AppPayment
          key={attempt}
          product={product}
          outcome={payment.outcome}
          onRetry={retryPayment}
        />
        <footer className="flex justify-end">
          <button type="button" onClick={closePurchase} className={stationSecondaryButtonClassName}>
            Close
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
      <PaymentForm key={attempt} product={product} form={payment.form} onRetry={retryPayment} />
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

/** What a failure to start the payment means for the player. */
function usePaymentFailure() {
  const { refresh, requireAccount } = useShop()
  const [error, setError] = useState<'offer_gone' | 'failed' | null>(null)

  const handleFailure = useCallback(
    (failure: unknown) => {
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
    [refresh, requireAccount],
  )
  return { error, handleFailure }
}

type AppPaymentProps = {
  product: ShopProduct
  outcome: Promise<AppPurchaseOutcome>
  onRetry: () => void
}

/** Behind the payment sheet of the phone's store, then what came of it. */
function AppPayment({ product, outcome, onRetry }: AppPaymentProps) {
  const { markPaid, closePurchase } = useShop()
  const [ended, setEnded] = useState<Exclude<AppPurchaseOutcome, 'delivered' | 'cancelled'> | null>(
    null,
  )
  const { error, handleFailure } = usePaymentFailure()

  useEffect(() => {
    let isCancelled = false
    outcome.then(
      (next) => {
        if (isCancelled) {
          return
        }
        if (next === 'delivered') {
          markPaid()
        } else if (next === 'cancelled') {
          closePurchase()
        } else {
          setEnded(next)
        }
      },
      (failure: unknown) => {
        if (!isCancelled) {
          handleFailure(failure)
        }
      },
    )
    return () => {
      isCancelled = true
    }
  }, [outcome, markPaid, closePurchase, handleFailure])

  if (error === 'offer_gone') {
    return <ErrorState message="This offer is no longer available." />
  }
  if (error === 'failed') {
    return <ErrorState message="The store could not start the payment." onRetry={onRetry} />
  }
  if (ended === null) {
    return <LoadingState showsText>Waiting for the store...</LoadingState>
  }
  const name = productName(product)
  const messages = {
    pending: `Your payment is not confirmed yet. ${name} arrives as soon as it is, and you can go on playing.`,
    refused:
      'This purchase was not accepted, so nothing was delivered. The store returns what you paid.',
    other_player: `The store account of this phone already has ${name} for another player of the game. Nothing was delivered here.`,
    unknown:
      'The game could not recognize this payment. Write to us with the number of your receipt, from the Help page.',
  }
  return (
    <p role="status" className="m-0 text-sm text-slate-200">
      {messages[ended]}
    </p>
  )
}

type PaymentFormProps = {
  product: ShopProduct
  form: Promise<StripeForm>
  onRetry: () => void
}

/** Stripe's form, locked until the API has recorded the buyer's consent. */
function PaymentForm({ product, form, onRetry }: PaymentFormProps) {
  const { markPaid } = useShop()
  const [opened, setOpened] = useState<StripeForm | null>(null)
  const [consent, setConsent] = useState<'missing' | 'saving' | 'recorded'>('missing')
  const { error, handleFailure } = usePaymentFailure()

  useEffect(() => {
    let isCancelled = false
    form.then(
      (next) => {
        if (!isCancelled) {
          setOpened(next)
        }
      },
      (failure: unknown) => {
        if (!isCancelled) {
          handleFailure(failure)
        }
      },
    )
    return () => {
      isCancelled = true
    }
  }, [form, handleFailure])

  const isSaving = consent === 'saving'
  useEffect(() => {
    // The box may be ticked while the form still loads.
    if (!isSaving || opened === null) {
      return
    }
    let isCancelled = false
    requestDelivery(product, opened).then(
      (next) => {
        if (!isCancelled) {
          setOpened(next)
          setConsent('recorded')
        }
      },
      (failure: unknown) => {
        if (!isCancelled) {
          handleFailure(failure)
        }
      },
    )
    return () => {
      isCancelled = true
    }
  }, [isSaving, opened, product, handleFailure])

  if (error === 'offer_gone') {
    return <ErrorState message="This offer is no longer available." />
  }
  if (error === 'failed') {
    return <ErrorState message="The payment form could not be opened." onRetry={onRetry} />
  }
  const isLocked = consent !== 'recorded'
  return (
    <>
      <DeliveryConsent
        product={product}
        isGiven={consent !== 'missing'}
        onChange={(isGiven) => setConsent(isGiven ? 'saving' : 'missing')}
      />
      {opened === null ? (
        <LoadingState showsText>Opening the payment form...</LoadingState>
      ) : (
        // `inert` also keeps the mouse and the keyboard out of Stripe's frame.
        <div
          inert={isLocked}
          className={`overflow-hidden rounded-xl bg-white transition-opacity ${isLocked ? 'opacity-40' : ''}`}
        >
          <opened.Checkout
            key={opened.clientSecret}
            stripe={opened.stripe}
            clientSecret={opened.clientSecret}
            onPaid={markPaid}
          />
        </div>
      )}
    </>
  )
}
