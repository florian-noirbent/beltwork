import type { JournalEventType, ShopResponse } from '@beltwork/contracts'
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { apiErrorCodeOf } from '../../api/errors'
import { useIsPageVisible } from '../../hooks/useIsPageVisible'
import type { JournalBannerNotification } from '../../types/app'
import { trackAction } from '../effects/actionFeedback'
import { useAuthSession } from '../auth/useAuthSession'
import { useJournalNotifications } from '../journal/useJournalNotifications'
import { useStation } from '../station/useStation'
import { useWallet } from '../wallet/useWallet'
import { isNativeApp } from '../../native/nativeApp'
import { cancelVipRenewal, claimDailyGift, fetchShop, markDealShown } from './api'
import { followAppPurchases, restoreAppPurchases } from './appPurchases'
import { takeDeliveredPurchase } from './rememberedPurchase'
import { isGiftReady, type ShopProduct } from './shopModels'
import { ShopContext, type ShopContextValue } from './shopContext'
import { usePurchase } from './usePurchase'
import { useStorePrices } from './useStorePrices'

const CONSTRUCTION_COMPLETED: JournalEventType = 'station.building.construction.completed.v1'
/** For a browser whose clock is ahead, and between two tries when a load fails. */
const MIN_GIFT_REFRESH_MS = 10_000

const PURCHASE_RECEIVED: JournalEventType = 'shop.purchase.received.v1'
const VIP_STARTED: JournalEventType = 'station.vip.started.v1'

function newestEntryId(
  notifications: readonly JournalBannerNotification[],
  type: JournalEventType,
): string | null {
  return notifications.find(({ eventType }) => eventType === type)?.id ?? null
}

/**
 * Holds the store of the shell. `GET /v1/shop` settles no station, so the first load waits for the
 * first station snapshot, whose settle writes the journal entry that unlocks a deal. It loads again
 * when the player saves their account and when the journal tells of a finished construction or of a
 * purchase or a VIP that started, and never polls but for a purchase on its way. After a daily gift it loads again at the reset.
 */
export function ShopProvider({ children }: { children: ReactNode }) {
  const { profile } = useAuthSession()
  const { playerStation, inventoryError, refreshStationSnapshot } = useStation()
  const { refresh: refreshWallet } = useWallet()
  const { notifications } = useJournalNotifications()
  const [shop, setShop] = useState<ShopResponse | null>(null)
  const [hasFailed, setHasFailed] = useState(false)
  const [deliveredProduct, setDeliveredProduct] = useState<ShopProduct | null>(null)
  const hasReceivedPurchaseRef = useRef(false)
  /** Counts the loads, so that an answer older than the last change is dropped. */
  const loadSequenceRef = useRef(0)

  const refresh = useCallback(() => {
    const sequence = ++loadSequenceRef.current
    fetchShop().then(
      (next) => {
        if (sequence === loadSequenceRef.current) {
          setShop(next)
          setHasFailed(false)
          const product = takeDeliveredPurchase(profile.id, next, hasReceivedPurchaseRef.current)
          if (product !== null) {
            setDeliveredProduct(product)
          }
        }
      },
      () => {
        if (sequence === loadSequenceRef.current) {
          setHasFailed(true)
        }
      },
    )
  }, [profile.id])

  const refreshAll = useCallback(() => {
    refresh()
    refreshWallet()
    refreshStationSnapshot().catch(() => undefined)
  }, [refresh, refreshWallet, refreshStationSnapshot])

  const hasFirstSnapshotEnded = playerStation !== null || inventoryError !== null
  useEffect(() => {
    if (hasFirstSnapshotEnded) {
      refresh()
    }
  }, [hasFirstSnapshotEnded, profile.authType, refresh])

  useEffect(() => {
    if (isNativeApp() && hasFirstSnapshotEnded) {
      return followAppPurchases(refreshAll)
    }
  }, [hasFirstSnapshotEnded, refreshAll])

  const restorePurchases = useCallback(async () => {
    const hasRestored = await restoreAppPurchases()
    refreshAll()
    return hasRestored
  }, [refreshAll])

  const constructionEntryId = newestEntryId(notifications, CONSTRUCTION_COMPLETED)
  useEffect(() => {
    if (constructionEntryId !== null) {
      refresh()
    }
  }, [constructionEntryId, refresh])

  const purchaseEntryId = newestEntryId(notifications, PURCHASE_RECEIVED)
  useEffect(() => {
    if (purchaseEntryId !== null) {
      hasReceivedPurchaseRef.current = true
      refreshAll()
    }
  }, [purchaseEntryId, refreshAll])

  const vipEntryId = newestEntryId(notifications, VIP_STARTED)
  useEffect(() => {
    if (vipEntryId !== null) {
      refresh()
    }
  }, [vipEntryId, refresh])

  const change = useCallback((update: (shop: ShopResponse) => ShopResponse) => {
    loadSequenceRef.current += 1
    setShop((current) => current && update(current))
  }, [])

  const showDeal = useCallback(
    (dealId: string) => {
      markDealShown(dealId).then(
        (shown) =>
          change((current) => ({
            ...current,
            deals: current.deals.map((deal) => (deal.id === shown.id ? shown : deal)),
          })),
        (error: unknown) => {
          if (apiErrorCodeOf(error) === 'deal_not_available') {
            refresh()
          }
        },
      )
    },
    [change, refresh],
  )

  const claimGift = useCallback(async () => {
    const gift = await trackAction(claimDailyGift())
    change((current) => ({ ...current, daily_gift: gift }))
    refreshWallet()
    refreshStationSnapshot().catch(() => undefined)
  }, [change, refreshWallet, refreshStationSnapshot])

  // Each load gives a new object, which starts the timer again. So does the return to the page, since
  // a browser stops the timers of a sleeping tab.
  const gift = shop?.daily_gift ?? null
  const isPageVisible = useIsPageVisible()
  useEffect(() => {
    if (gift === null || isGiftReady(gift) || !isPageVisible) {
      return
    }
    let timer: ReturnType<typeof setTimeout>
    const refreshAtReset = () => {
      const delayMs = Math.max(Date.parse(gift.resets_at) - Date.now(), MIN_GIFT_REFRESH_MS)
      timer = setTimeout(() => {
        refresh()
        refreshAtReset()
      }, delayMs)
    }
    refreshAtReset()
    return () => clearTimeout(timer)
  }, [gift, isPageVisible, refresh])

  const cancelVip = useCallback(async () => {
    const vip = await cancelVipRenewal()
    change((current) => ({ ...current, vip }))
  }, [change])

  const closeDelivery = useCallback(() => setDeliveredProduct(null), [])

  const purchaseState = usePurchase(profile.id, shop, refreshAll)
  const storePrices = useStorePrices(shop)

  const value = useMemo<ShopContextValue>(
    () => ({
      ...purchaseState,
      shop,
      hasFailed,
      refresh,
      showDeal,
      claimGift,
      cancelVip,
      storePrices,
      restorePurchases,
      deliveredProduct,
      closeDelivery,
    }),
    [
      purchaseState,
      shop,
      hasFailed,
      refresh,
      showDeal,
      claimGift,
      cancelVip,
      storePrices,
      restorePurchases,
      deliveredProduct,
      closeDelivery,
    ],
  )

  return <ShopContext.Provider value={value}>{children}</ShopContext.Provider>
}
