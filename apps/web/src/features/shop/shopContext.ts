import type { ShopResponse } from '@beltwork/contracts'
import { createContext } from 'react'
import type { ShopProduct } from './shopModels'
import type { PurchaseState } from './usePurchase'
import type { StorePrices } from './useStorePrices'

export type ShopContextValue = PurchaseState & {
  /** `null` before the first answer. A failed load keeps the last one. */
  shop: ShopResponse | null
  hasFailed: boolean
  refresh: () => void
  /** Of the phone app's store. `null` on the web and until it has answered. */
  storePrices: StorePrices | null
  /** In a phone app. Answers whether the player has a purchase of the store. */
  restorePurchases: () => Promise<boolean>
  /** Starts the time limit of a deal that the player now sees. */
  showDeal: (dealId: string) => void
  /** Opens the daily gift. Rejects when it could not be opened. */
  claimGift: () => Promise<void>
  /** What was bought and has just reached the player, until its celebration is closed. */
  deliveredProduct: ShopProduct | null
  closeDelivery: () => void
  /** Rejects when the renewal could not be stopped. */
  cancelVip: () => Promise<void>
}

export const ShopContext = createContext<ShopContextValue | null>(null)
