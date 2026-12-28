import type { ShopDeal } from '@beltwork/contracts'
import { type ReactNode, useEffect, useId } from 'react'
import { Link } from 'react-router-dom'
import { EmptyState, ErrorState, LoadingState } from '../components/feedback/StateMessages'
import { DealOffer } from '../components/shop/DealOffer'
import { VipOffer } from '../components/shop/VipOffer'
import { stationTitleClassName, stationSectionWrapperClassName } from '../components/styles'
import { isStoreShown } from '../features/shop/shopModels'
import { useShop } from '../features/shop/useShop'
import { WITHDRAWAL_PATH } from '../features/site/sitePaths'

function ProductCard({ name, children }: { name: string; children: ReactNode }) {
  const titleId = useId()
  return (
    <section
      aria-labelledby={titleId}
      className={`${stationSectionWrapperClassName} content-start gap-3`}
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
      <h2 className="m-0 font-display text-xl font-medium text-slate-50">Store</h2>
      {shop === null ? (
        hasFailed ? (
          <ErrorState message="The store could not be loaded." onRetry={refresh} />
        ) : (
          <LoadingState>Loading the store...</LoadingState>
        )
      ) : !isStoreShown(shop) ? (
        <EmptyState>The store is closed.</EmptyState>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          {shop.vip === null ? null : (
            <ProductCard name={shop.vip.name}>
              <VipOffer vip={shop.vip} />
            </ProductCard>
          )}
          {shop.deals.length === 0 ? (
            <ProductCard name="Deals">
              <EmptyState>
                No deal right now, commander. Keep growing your station: new deals show up here.
              </EmptyState>
            </ProductCard>
          ) : (
            shop.deals.map((deal) => <DealCard key={deal.id} deal={deal} />)
          )}
        </div>
      )}
      <footer className="text-xs">
        <Link to={WITHDRAWAL_PATH} className="text-sky-200 underline underline-offset-2">
          Withdraw from a purchase
        </Link>
      </footer>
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
