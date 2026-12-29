import type { SubmitEvent } from 'react'
import { Link } from 'react-router-dom'
import type { ShopProduct } from '../../features/shop/shopModels'
import { SALES_TERMS_PATH } from '../../features/site/sitePaths'
import { stationButtonClassName } from '../styles'

/**
 * EU law lets a buyer give up the 14 days to withdraw from digital content that is delivered at
 * once, but not those of a service such as VIP, for which they then pay the days they had. Both take
 * a statement of its own, never ticked in advance (ADR-0016, section 8).
 */
const STATEMENTS: Record<ShopProduct['kind'], string> = {
  deal: 'Deliver my purchase right away. I understand that I then lose my right to withdraw within 14 days.',
  vip: 'Start VIP right away. I understand that if I withdraw within 14 days, I pay for the days I had it.',
}

type DeliveryConsentProps = {
  product: ShopProduct
  onConsent: () => void
}

/** The step before the payment form, which has no place for a statement of ours. */
export function DeliveryConsent({ product, onConsent }: DeliveryConsentProps) {
  const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    onConsent()
  }
  return (
    <form onSubmit={handleSubmit} className="grid gap-3">
      <label className="flex cursor-pointer items-start gap-3 text-sm text-slate-200">
        <input type="checkbox" required className="mt-0.5 size-4 shrink-0 accent-sky-400" />
        {STATEMENTS[product.kind]}
      </label>
      <p className="m-0 text-xs text-slate-300">
        By going on, you accept the {/* In a new tab, so that the purchase stays. */}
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
      <button type="submit" className={`${stationButtonClassName} justify-self-end`}>
        Continue to payment
      </button>
    </form>
  )
}
