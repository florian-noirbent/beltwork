import type { ShopResponse } from '@beltwork/contracts'
import { createContext } from 'react'
import type { PurchaseState } from './usePurchase'

export type ShopContextValue = PurchaseState & {
  /** `null` before the first answer. A failed load keeps the last one. */
  shop: ShopResponse | null
  hasFailed: boolean
  refresh: () => void
  /** Starts the time limit of a deal that the player now sees. */
  showDeal: (dealId: string) => void
  /** Opens the daily gift. Rejects when it could not be opened. */
  claimGift: () => Promise<void>
  /** Rejects when the renewal could not be stopped. */
  cancelVip: () => Promise<void>
}

export const ShopContext = createContext<ShopContextValue | null>(null)
