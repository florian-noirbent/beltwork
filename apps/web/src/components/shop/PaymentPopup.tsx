import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useCallback, useEffect, useState } from 'react'
import { apiErrorCodeOf } from '../../api/errors'
import type { AppPurchaseOutcome } from '../../features/shop/appPurchases'
import { productName, type ShopProduct } from '../../features/shop/shopModels'
import { requestDelivery, type StripeForm } from '../../features/shop/stripe'
import { useShop } from '../../features/shop/useShop'
import { ErrorState, LoadingState } from '../feedback/StateMessages'
import { UiIcon } from '../icons/UiIcon'
import { Popup } from '../popup/Popup'
import { stationButtonClassName, stationSecondaryButtonClassName } from '../styles'
import { DealContents } from './DealContents'
import { DeliveryConsent } from './DeliveryConsent'

/** The payment of a product inside the game, then the wait for its delivery. */
export function PaymentPopup() {
  const { purchase, retryPayment, closePurchase } = useShop()
  if (purchase === null || !purchase.isPopupOpen) {
    return null
  }
  const { product, attempt, payment, isPaid, isDelivered } = purchase
  const name = productName(product)

  if (isDelivered) {
    // `PurchaseCelebration` takes over.
    return null
  }
  if (isPaid) {
    return (
      <Popup title={t`Payment received`} onClose={closePurchase}>
        <PurchaseOnItsWay product={product} />
        <footer className="flex justify-end">
          <button type="button" onClick={closePurchase} className={stationButtonClassName}>
            <Trans>Back to the game</Trans>
          </button>
        </footer>
      </Popup>
    )
  }
  if (payment.kind === 'app') {
    return (
      <Popup title={t`Buy ${name}`} onClose={closePurchase}>
        <AppPayment
          key={attempt}
          product={product}
          outcome={payment.outcome}
          onRetry={retryPayment}
        />
        <footer className="flex justify-end">
          <button type="button" onClick={closePurchase} className={stationSecondaryButtonClassName}>
            <Trans>Close</Trans>
          </button>
        </footer>
      </Popup>
    )
  }
  return (
    <Popup
      title={t`Pay for ${name}`}
      onClose={closePurchase}
      widthClassName="max-w-xl"
      closeLabel={t`Close the payment form`}
    >
      <PaymentForm key={attempt} product={product} form={payment.form} onRetry={retryPayment} />
      <footer className="flex flex-wrap items-center justify-between gap-2">
        <p className="m-0 text-xs text-slate-300">
          <Trans>Stripe handles the payment securely.</Trans>
        </p>
        <button type="button" onClick={closePurchase} className={stationSecondaryButtonClassName}>
          <Trans>Cancel</Trans>
        </button>
      </footer>
    </Popup>
  )
}

function PurchaseOnItsWay({ product }: { product: ShopProduct }) {
  return (
    <>
      <div className="flex items-center gap-3">
        <span className="grid size-10 shrink-0 animate-breathe place-items-center rounded-full border border-emerald-300/50 bg-emerald-400/10 text-emerald-200">
          <UiIcon name="check" className="size-5" />
        </span>
        <p role="status" className="m-0 text-sm text-slate-200">
          <Trans>
            Your payment went through. {productName(product)} arrives in a moment, and you can go on
            playing.
          </Trans>
        </p>
      </div>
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
    return <ErrorState message={t`This offer is no longer available.`} />
  }
  if (error === 'failed') {
    return <ErrorState message={t`The store could not start the payment.`} onRetry={onRetry} />
  }
  if (ended === null) {
    return (
      <LoadingState showsText>
        <Trans>Waiting for the store...</Trans>
      </LoadingState>
    )
  }
  const name = productName(product)
  const messages = {
    pending: t`Your payment is not confirmed yet. ${name} arrives as soon as it is, and you can go on playing.`,
    refused: t`This purchase was not accepted, so nothing was delivered. The store returns what you paid.`,
    other_player: t`The store account of this phone already has ${name} for another player of the game. Nothing was delivered here.`,
    unknown: t`The game could not recognize this payment. Write to us with the number of your receipt, from the Help page.`,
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

/** Stripe's form, which slides open once the API has recorded the buyer's consent. */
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
    return <ErrorState message={t`This offer is no longer available.`} />
  }
  if (error === 'failed') {
    return <ErrorState message={t`The payment form could not be opened.`} onRetry={onRetry} />
  }
  const isLocked = consent !== 'recorded'
  return (
    <>
      <DeliveryConsent
        product={product}
        isGiven={consent !== 'missing'}
        onChange={(isGiven) => setConsent(isGiven ? 'saving' : 'missing')}
      />
      {opened === null || consent === 'saving' ? (
        <LoadingState showsText>
          <Trans>Opening the payment form...</Trans>
        </LoadingState>
      ) : null}
      {opened === null ? null : (
        // `inert` also keeps the mouse and the keyboard out of Stripe's frame.
        <div
          inert={isLocked}
          className={`grid transition-[grid-template-rows,opacity] duration-500 ease-out-soft ${isLocked ? 'grid-rows-[0fr] opacity-0' : 'grid-rows-[1fr]'}`}
        >
          <div className="min-h-0 overflow-hidden rounded-xl bg-white">
            <opened.Checkout
              key={opened.clientSecret}
              stripe={opened.stripe}
              clientSecret={opened.clientSecret}
              onPaid={markPaid}
            />
          </div>
        </div>
      )}
    </>
  )
}
