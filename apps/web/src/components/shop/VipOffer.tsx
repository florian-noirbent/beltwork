import type { ShopVip } from '@beltwork/contracts'
import { useState } from 'react'
import { formatPrice, VIP_IMAGE_PATH } from '../../features/shop/shopModels'
import { useShop } from '../../features/shop/useShop'
import { ErrorState } from '../feedback/StateMessages'
import { Popup } from '../popup/Popup'
import { stationButtonClassName, stationSecondaryButtonClassName } from '../styles'
import { BuyButton } from './BuyButton'
import { SaleConditions } from './SaleConditions'
import { StoreImage } from './StoreImage'

/** In the player's locale. */
function formatDate(at: string): string {
  return new Date(at).toLocaleDateString(undefined, { dateStyle: 'long' })
}

function VipStatus({ vip }: { vip: ShopVip }) {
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
  const price = formatPrice(vip.price_cents, vip.currency)

  return (
    <>
      <StoreImage src={VIP_IMAGE_PATH} />
      <p className="m-0 text-sm text-slate-300">{vip.description}</p>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="m-0 font-display text-xl text-slate-50">
            {price} <span className="text-sm text-slate-300">per month</span>
          </p>
          <p className="m-0 text-xs text-slate-300">
            {vip.status === 'none'
              ? 'Billed monthly until you cancel, taxes included'
              : 'Taxes included'}
          </p>
          {vip.status === 'none' ? (
            <SaleConditions refunds="A started month is not refunded, unless the law says so." />
          ) : null}
          <VipStatus vip={vip} />
        </div>
        {vip.status === 'none' ? (
          <BuyButton product={{ kind: 'vip', vip }}>Subscribe</BuyButton>
        ) : null}
        {vip.status === 'active' ? (
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={() => setIsConfirming(true)}
            className={stationSecondaryButtonClassName}
          >
            Cancel renewal
          </button>
        ) : null}
      </div>
      {isConfirming ? (
        <CancelRenewalPopup vip={vip} onClose={() => setIsConfirming(false)} />
      ) : null}
    </>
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
        {vip.paid_until === null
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
