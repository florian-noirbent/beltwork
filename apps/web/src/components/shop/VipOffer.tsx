import type { ShopVip } from '@beltwork/contracts'
import { useState } from 'react'
import {
  APP_STORE_NAMES,
  isAppStore,
  STORE_SUBSCRIPTIONS_URLS,
  VIP_IMAGE_PATH,
} from '../../features/shop/shopModels'
import { useProductPrice } from '../../features/shop/useProductPrice'
import { useShop } from '../../features/shop/useShop'
import { isNativeApp } from '../../native/nativeApp'
import { ErrorState } from '../feedback/StateMessages'
import { UiIcon } from '../icons/UiIcon'
import { Popup } from '../popup/Popup'
import { stationButtonClassName, stationSecondaryButtonClassName } from '../styles'
import { BuyButton } from './BuyButton'
import { perkClassName, perkListClassName } from './perkStyles'
import { ProductPrice } from './ProductPrice'
import { SaleConditions } from './SaleConditions'
import { StoreImage } from './StoreImage'

/** In the player's locale. */
function formatDate(at: string): string {
  return new Date(at).toLocaleDateString(undefined, { dateStyle: 'long' })
}

function VipStatus({ vip }: { vip: ShopVip }) {
  if (vip.status === 'payment_failed') {
    return (
      <p className="m-0 max-w-prose text-sm text-amber-200">
        {vip.name} is off, because your last payment did not go through.{' '}
        {isAppStore(vip.store)
          ? `Update your payment method in ${APP_STORE_NAMES[vip.store]} to get it back.`
          : 'Subscribe again to get it back, or cancel so that no other payment is tried.'}
      </p>
    )
  }
  if (vip.status === 'none' || vip.paid_until === null) {
    return null
  }
  const date = <time dateTime={vip.paid_until}>{formatDate(vip.paid_until)}</time>
  return (
    <p className="m-0 text-xs text-emerald-200">
      {vip.status === 'active' ? (
        <>Active. Renews on {date}.</>
      ) : (
        <>Active until {date}. It does not renew.</>
      )}
    </p>
  )
}

/** The monthly subscription without its name, which the title of the card shows. */
export function VipOffer({ vip }: { vip: ShopVip }) {
  const [isConfirming, setIsConfirming] = useState(false)
  const { shop } = useShop()
  const { store } = vip
  const canSubscribe =
    vip.status === 'none' ||
    (vip.status === 'payment_failed' && !isAppStore(store) && shop?.enabled === true)
  const isRenewing = vip.status === 'active' || vip.status === 'payment_failed'
  const price = useProductPrice({ kind: 'vip', vip })

  return (
    <div className="flex grow flex-col gap-3">
      <StoreImage src={VIP_IMAGE_PATH} />
      <ul aria-label={`What ${vip.name} gives`} className={perkListClassName}>
        {vip.perks.map((perk) => (
          <li key={perk} className={perkClassName}>
            <UiIcon name="check" className="size-5 shrink-0 text-emerald-300" />
            {perk}
          </li>
        ))}
      </ul>
      <div className="mt-auto grid gap-2">
        <div>
          {!canSubscribe && (isNativeApp() || isAppStore(store)) ? null : (
            <>
              <ProductPrice price={price}>
                {' '}
                <span className="text-sm text-slate-300">per month</span>
              </ProductPrice>
              <p className="m-0 text-xs text-slate-300">
                {isNativeApp()
                  ? 'Renews monthly until you cancel in the settings of the store'
                  : canSubscribe
                    ? 'Billed monthly until you cancel, taxes included'
                    : 'Taxes included'}
              </p>
            </>
          )}
          <VipStatus vip={vip} />
        </div>
        {canSubscribe && price !== null ? (
          <BuyButton product={{ kind: 'vip', vip }}>Subscribe</BuyButton>
        ) : null}
        {isAppStore(store) ? (
          <a
            href={STORE_SUBSCRIPTIONS_URLS[store]}
            target="_blank"
            rel="noreferrer"
            className={`${stationSecondaryButtonClassName} text-center no-underline`}
          >
            Manage in {APP_STORE_NAMES[store]}
          </a>
        ) : isRenewing ? (
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={() => setIsConfirming(true)}
            className={stationSecondaryButtonClassName}
          >
            Cancel renewal
          </button>
        ) : null}
        {canSubscribe ? <SaleConditions refunds="A started month is not refunded." /> : null}
      </div>
      {isConfirming ? (
        <CancelRenewalPopup vip={vip} onClose={() => setIsConfirming(false)} />
      ) : null}
    </div>
  )
}

function CancelRenewalPopup({ vip, onClose }: { vip: ShopVip; onClose: () => void }) {
  const { cancelVip } = useShop()
  const [status, setStatus] = useState<'asking' | 'sending' | 'failed'>('asking')

  const confirm = () => {
    setStatus('sending')
    cancelVip().then(onClose, () => setStatus('failed'))
  }
  return (
    <Popup title={`Cancel the renewal of ${vip.name}?`} onClose={onClose}>
      <p className="m-0 text-sm text-slate-200">
        {vip.status === 'payment_failed' || vip.paid_until === null
          ? 'You will not be charged again.'
          : `You keep ${vip.name} until ${formatDate(vip.paid_until)}, and you will not be charged again.`}
      </p>
      {status === 'failed' ? (
        <ErrorState message="The renewal could not be cancelled. Please try again." />
      ) : null}
      <footer className="flex flex-wrap justify-end gap-2">
        <button type="button" onClick={onClose} className={stationSecondaryButtonClassName}>
          Keep {vip.name}
        </button>
        <button
          type="button"
          onClick={confirm}
          disabled={status === 'sending'}
          className={stationButtonClassName}
        >
          Cancel renewal
        </button>
      </footer>
    </Popup>
  )
}
