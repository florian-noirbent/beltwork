import type { JournalEventType, ShopResponse } from '@beltwork/contracts'
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { apiErrorCodeOf } from '../../api/errors'
import type { JournalBannerNotification } from '../../types/app'
import { useAuthSession } from '../auth/useAuthSession'
import { useJournalNotifications } from '../journal/useJournalNotifications'
import { useStation } from '../station/useStation'
import { useWallet } from '../wallet/useWallet'
import { cancelVipRenewal, fetchShop, markDealShown } from './api'
import { ShopContext, type ShopContextValue } from './shopContext'
import { usePurchase } from './usePurchase'

const CONSTRUCTION_COMPLETED: JournalEventType = 'station.building.construction.completed.v1'
const PURCHASE_RECEIVED: JournalEventType = 'shop.purchase.received.v1'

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
 * purchase, and never polls but for a purchase on its way.
 */
export function ShopProvider({ children }: { children: ReactNode }) {
  const { profile } = useAuthSession()
  const { playerStation, inventoryError, refreshStationSnapshot } = useStation()
  const { refresh: refreshWallet } = useWallet()
  const { notifications } = useJournalNotifications()
  const [shop, setShop] = useState<ShopResponse | null>(null)
  const [hasFailed, setHasFailed] = useState(false)
  /** Counts the loads, so that an answer older than the last change is dropped. */
  const loadSequenceRef = useRef(0)

  const refresh = useCallback(() => {
    const sequence = ++loadSequenceRef.current
    fetchShop().then(
      (next) => {
        if (sequence === loadSequenceRef.current) {
          setShop(next)
          setHasFailed(false)
        }
      },
      () => {
        if (sequence === loadSequenceRef.current) {
          setHasFailed(true)
        }
      },
    )
  }, [])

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

  const constructionEntryId = newestEntryId(notifications, CONSTRUCTION_COMPLETED)
  useEffect(() => {
    if (constructionEntryId !== null) {
      refresh()
    }
  }, [constructionEntryId, refresh])

  const purchaseEntryId = newestEntryId(notifications, PURCHASE_RECEIVED)
  useEffect(() => {
    if (purchaseEntryId !== null) {
      refreshAll()
    }
  }, [purchaseEntryId, refreshAll])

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

  const cancelVip = useCallback(async () => {
    const vip = await cancelVipRenewal()
    change((current) => ({ ...current, vip }))
  }, [change])

  const purchaseState = usePurchase(shop, refreshAll)

  const value = useMemo<ShopContextValue>(
    () => ({ ...purchaseState, shop, hasFailed, refresh, showDeal, cancelVip }),
    [purchaseState, shop, hasFailed, refresh, showDeal, cancelVip],
  )

  return <ShopContext.Provider value={value}>{children}</ShopContext.Provider>
}
