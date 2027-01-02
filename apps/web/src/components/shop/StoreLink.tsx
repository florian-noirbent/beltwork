import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { NavLink } from 'react-router-dom'
import { isGiftReady, STORE_PATH } from '../../features/shop/shopModels'
import { useShop } from '../../features/shop/useShop'
import { UiIcon } from '../icons/UiIcon'

/** The Store button of the station menu. It says when a deal or the daily gift waits. */
export function StoreLink({ onClick }: { onClick: () => void }) {
  const { shop } = useShop()
  const hasDeal = shop !== null && shop.deals.length > 0
  const hasGift = isGiftReady(shop?.daily_gift)

  return (
    <NavLink
      to={STORE_PATH}
      onClick={onClick}
      className={({ isActive }) =>
        `flex items-center gap-3 rounded-2xl border px-3 py-2.5 text-sm font-medium text-amber-100 transition duration-200 ease-out hover:border-amber-300/50 hover:bg-amber-400/15 ${isActive ? 'border-amber-300/50 bg-amber-400/15' : 'border-amber-300/25 bg-amber-400/8'} ${hasGift ? 'bw-gift-glow' : ''}`
      }
    >
      <UiIcon name="store" className="size-[18px] text-amber-300" />
      <Trans>Store</Trans>
      {hasGift || hasDeal ? (
        <span className="ml-auto rounded-full bg-amber-400/15 px-2 py-px text-[11px] text-amber-200">
          {hasGift ? t`Free gift` : t`Deal`}
        </span>
      ) : null}
    </NavLink>
  )
}
