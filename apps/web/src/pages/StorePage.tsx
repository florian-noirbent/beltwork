import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import type { ShopDeal } from '@beltwork/contracts'
import { type ReactNode, useEffect, useId } from 'react'
import { EmptyState, ErrorState, LoadingState } from '../components/feedback/StateMessages'
import { DailyGiftOffer } from '../components/shop/DailyGiftOffer'
import { DealOffer } from '../components/shop/DealOffer'
import { RestorePurchases } from '../components/shop/RestorePurchases'
import { VipOffer } from '../components/shop/VipOffer'
import { stationCardClassName, stationTitleClassName } from '../components/styles'
import { isStoreShown } from '../features/shop/shopModels'
import { useShop } from '../features/shop/useShop'
import { isNativeApp } from '../native/nativeApp'

function ProductCard({ name, children }: { name: string; children: ReactNode }) {
  const titleId = useId()
  return (
    <section
      aria-labelledby={titleId}
      className={`${stationCardClassName} flex min-w-0 flex-col gap-3 p-4`}
    >
      <h3 id={titleId} className={`m-0 ${stationTitleClassName}`}>
        {name}
      </h3>
      {children}
    </section>
  )
}

export function StorePage() {
  const { shop, hasFailed, refresh } = useShop()

  useEffect(() => refresh(), [refresh])

  return (
    <div className="grid min-h-0 content-start gap-4 overflow-y-auto pb-4">
      <h2 className="m-0 font-display text-xl font-medium text-slate-50">
        <Trans>Store</Trans>
      </h2>
      {shop === null ? (
        hasFailed ? (
          <ErrorState message={t`The store could not be loaded.`} onRetry={refresh} />
        ) : (
          <LoadingState>
            <Trans>Loading the store...</Trans>
          </LoadingState>
        )
      ) : !isStoreShown(shop) ? (
        <EmptyState>
          <Trans>The store is closed.</Trans>
        </EmptyState>
      ) : (
        <div className="grid gap-4 sm:grid-cols-[repeat(auto-fill,20rem)]">
          {shop.daily_gift === null ? null : (
            <ProductCard name={t`Daily gift`}>
              <DailyGiftOffer gift={shop.daily_gift} />
            </ProductCard>
          )}
          {shop.vip === null ? null : (
            <ProductCard name={shop.vip.name}>
              <VipOffer vip={shop.vip} />
            </ProductCard>
          )}
          {!shop.enabled ? null : shop.deals.length === 0 ? (
            <ProductCard name={t`Deals`}>
              <EmptyState>
                <Trans>
                  No deal right now, commander. Keep growing your station: new deals show up here.
                </Trans>
              </EmptyState>
            </ProductCard>
          ) : (
            shop.deals.map((deal) => <DealCard key={deal.id} deal={deal} />)
          )}
        </div>
      )}
      {isNativeApp() && shop?.enabled ? <RestorePurchases /> : null}
    </div>
  )
}

function DealCard({ deal }: { deal: ShopDeal }) {
  const { showDeal } = useShop()
  const isNew = deal.ends_at === null

  useEffect(() => {
    if (isNew) {
      showDeal(deal.id)
    }
  }, [deal.id, isNew, showDeal])

  return (
    <ProductCard name={deal.name}>
      <DealOffer deal={deal} />
    </ProductCard>
  )
}
