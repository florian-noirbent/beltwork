import { t } from '@lingui/core/macro'
import type { ShopDeal } from '@beltwork/contracts'
import type { Ref } from 'react'
import { useCatalog } from '../../features/catalog/useCatalog'
import { formatCredits } from '../../features/wallet/creditsFormat'
import { formatUnits } from '../../pages/market/marketFormat'
import { CatalogIcon } from '../catalog/CatalogIcon'
import { CountedAmount } from '../effects/CountedAmount'
import { UiIcon } from '../icons/UiIcon'
import { perkClassName, perkListClassName, perkRevealAt } from './perkStyles'

type DealContentsProps = {
  deal: Pick<ShopDeal, 'name' | 'credits' | 'resources'>
  /** The lines come one after the other, the first after this time. By default they are just there. */
  revealAfterMs?: number | null
  /** The amounts count up as their line comes. */
  countsUp?: boolean
  listRef?: Ref<HTMLUListElement>
}

export function DealContents({
  deal,
  revealAfterMs = null,
  countsUp = false,
  listRef,
}: DealContentsProps) {
  const { resources } = useCatalog()
  const lines = [
    ...(deal.credits > 0
      ? [
          {
            key: 'credits',
            className: 'text-amber-100',
            icon: <UiIcon name="credits" className="size-5 shrink-0 text-amber-300" />,
            amount: deal.credits,
            format: formatCredits,
            name: '',
          },
        ]
      : []),
    ...deal.resources.map(({ resource_key: key, amount }) => ({
      key,
      className: '',
      icon: (
        <CatalogIcon
          src={resources.iconPath(key)}
          family="resource"
          alt=""
          className="size-5 shrink-0 object-contain"
        />
      ),
      amount,
      format: formatUnits,
      name: ` ${resources.name(key)}`,
    })),
  ]

  return (
    <ul ref={listRef} aria-label={t`Contents of ${deal.name}`} className={perkListClassName}>
      {lines.map(({ key, className, icon, amount, format, name }, index) => {
        const reveal = perkRevealAt(revealAfterMs, index)
        return (
          <li
            key={key}
            className={`${perkClassName} ${className} ${reveal?.className ?? ''}`}
            style={reveal?.style}
          >
            {icon}
            <span className="min-w-0">
              <CountedAmount
                amount={amount}
                format={format}
                countsAfterMs={countsUp ? (reveal?.delayMs ?? 0) : null}
              />
              {name}
            </span>
          </li>
        )
      })}
    </ul>
  )
}
