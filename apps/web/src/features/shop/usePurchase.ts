import type { ShopResponse } from '@beltwork/contracts'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { isNativeApp } from '../../native/nativeApp'
import { expectGains } from '../effects/gainFlight'
import { buyInApp, type AppPurchaseOutcome } from './appPurchases'
import { markPurchasePaid, rememberPurchase } from './rememberedPurchase'
import { isDelivered, isSameProduct, type ShopProduct } from './shopModels'
import { openStripeForm, type StripeForm } from './stripe'

/** The payment event reaches the API within seconds. */
const DELIVERY_CHECK_MS = 2_000

/** After about two minutes the journal tells the player instead. */
const MAX_DELIVERY_CHECKS = 60

/** Stripe's form on the web, or the payment sheet of the phone's store. */
type Payment =
  | { kind: 'form'; form: Promise<StripeForm> }
  | { kind: 'app'; outcome: Promise<AppPurchaseOutcome> }

function startPayment(product: ShopProduct): Payment {
  return isNativeApp()
    ? { kind: 'app', outcome: buyInApp(product) }
    : { kind: 'form', form: openStripeForm(product) }
}

type Purchase = {
  product: ShopProduct
  /** Rises when the player starts the payment again after a failure. */
  attempt: number
  payment: Payment
  isPaid: boolean
  /** The player may close the payment form and wait for the delivery in the game. */
  isPopupOpen: boolean
}

export type PurchaseState = {
  purchase: (Purchase & { isDelivered: boolean }) | null
  /** A guest tried to buy, and must save their account first. */
  isAccountRequired: boolean
  buy: (product: ShopProduct) => void
  /** Starts the payment again after a failure. */
  retryPayment: () => void
  requireAccount: () => void
  dismissAccountRequirement: () => void
  markPaid: () => void
  closePurchase: () => void
  /** The product has arrived and was celebrated. */
  endPurchase: (delivered: ShopProduct) => void
}

/** The purchase in progress. `refreshAll` loads the store and what a purchase changes. */
export function usePurchase(
  playerId: string,
  shop: ShopResponse | null,
  refreshAll: () => void,
): PurchaseState {
  const [purchase, setPurchase] = useState<Purchase | null>(null)
  const [isAccountRequired, setIsAccountRequired] = useState(false)
  const needsAccount = shop?.account_required ?? false
  const isPaid = purchase?.isPaid ?? false
  const hasArrived = isPaid && shop !== null && isDelivered(purchase!.product, shop)

  useEffect(() => {
    if (!isPaid) {
      return
    }
    // Also once it has arrived: the wallet may have been read just before.
    refreshAll()
    if (hasArrived) {
      return
    }
    let checks = 0
    const timer = setInterval(() => {
      checks += 1
      if (checks >= MAX_DELIVERY_CHECKS) {
        clearInterval(timer)
      }
      refreshAll()
    }, DELIVERY_CHECK_MS)
    return () => clearInterval(timer)
  }, [isPaid, hasArrived, refreshAll])

  const requireAccount = useCallback(() => {
    setPurchase(null)
    setIsAccountRequired(true)
  }, [])

  const buy = useCallback(
    (product: ShopProduct) => {
      if (needsAccount) {
        requireAccount()
      } else {
        // Here and not in an effect of the popup, so that one press starts one payment.
        const payment = startPayment(product)
        rememberPurchase(playerId, product)
        setPurchase({ product, attempt: 0, payment, isPaid: false, isPopupOpen: true })
      }
    },
    [playerId, needsAccount, requireAccount],
  )

  const product = purchase?.product
  const retryPayment = useCallback(() => {
    if (product === undefined) {
      return
    }
    const payment = startPayment(product)
    setPurchase((current) => current && { ...current, attempt: current.attempt + 1, payment })
  }, [product])

  const dismissAccountRequirement = useCallback(() => setIsAccountRequired(false), [])

  const markPaid = useCallback(() => {
    if (product === undefined) {
      return
    }
    markPurchasePaid(playerId, product)
    if (product.kind === 'deal') {
      expectGains(product.deal, DELIVERY_CHECK_MS * MAX_DELIVERY_CHECKS)
    }
    setPurchase((current) => current && { ...current, isPaid: true })
  }, [playerId, product])

  const endPurchase = useCallback(
    (delivered: ShopProduct) =>
      setPurchase((current) =>
        current?.isPaid && isSameProduct(current.product, delivered) ? null : current,
      ),
    [],
  )

  const closePurchase = useCallback(
    () => setPurchase((current) => (current?.isPaid ? { ...current, isPopupOpen: false } : null)),
    [],
  )

  return useMemo(
    () => ({
      purchase: purchase === null ? null : { ...purchase, isDelivered: hasArrived },
      isAccountRequired,
      buy,
      retryPayment,
      requireAccount,
      dismissAccountRequirement,
      markPaid,
      closePurchase,
      endPurchase,
    }),
    [
      purchase,
      hasArrived,
      isAccountRequired,
      buy,
      retryPayment,
      requireAccount,
      dismissAccountRequirement,
      markPaid,
      closePurchase,
      endPurchase,
    ],
  )
}
