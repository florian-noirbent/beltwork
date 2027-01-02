import { Trans } from '@lingui/react/macro'
import type { ReactNode } from 'react'

/** `null` is a price that the store of a phone app has not told. */
export function ProductPrice({ price, children }: { price: string | null; children?: ReactNode }) {
  return price === null ? (
    <p className="m-0 text-sm text-slate-300">
      <Trans>The price is not available right now.</Trans>
    </p>
  ) : (
    <p className="m-0 font-display text-xl text-slate-50">
      {price}
      {children}
    </p>
  )
}
