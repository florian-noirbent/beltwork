import type { ShopDeal } from '@beltwork/contracts'
import { useCatalog } from '../../features/catalog/useCatalog'
import { formatCredits } from '../../features/wallet/creditsFormat'
import { formatUnits } from '../../pages/market/marketFormat'
import { CatalogIcon } from '../catalog/CatalogIcon'
import { UiIcon } from '../icons/UiIcon'
import { perkClassName, perkListClassName } from './perkStyles'

export function DealContents({ deal }: { deal: Pick<ShopDeal, 'name' | 'credits' | 'resources'> }) {
  const { resources } = useCatalog()

  return (
    <ul aria-label={`Contents of ${deal.name}`} className={perkListClassName}>
      {deal.credits > 0 ? (
        <li className={`${perkClassName} text-amber-100`}>
          <UiIcon name="credits" className="size-5 shrink-0 text-amber-300" />
          {formatCredits(deal.credits)}
        </li>
      ) : null}
      {deal.resources.map((line) => (
        <li key={line.resource_key} className={perkClassName}>
          <CatalogIcon
            src={resources.iconPath(line.resource_key)}
            family="resource"
            alt=""
            className="size-5 shrink-0 object-contain"
          />
          <span className="min-w-0">
            {formatUnits(line.amount)} {resources.name(line.resource_key)}
          </span>
        </li>
      ))}
    </ul>
  )
}
