import type { ShopDeal } from '@beltwork/contracts'
import { useCatalog } from '../../features/catalog/useCatalog'
import { formatCredits } from '../../features/wallet/creditsFormat'
import { formatUnits } from '../../pages/market/marketFormat'
import { CatalogIcon } from '../catalog/CatalogIcon'
import { UiIcon } from '../icons/UiIcon'

const lineClassName =
  'flex items-center gap-2 rounded-lg border border-slate-300/10 bg-slate-950/40 px-2.5 py-1.5'

export function DealContents({ deal }: { deal: ShopDeal }) {
  const { resources } = useCatalog()

  return (
    <ul
      aria-label={`Contents of ${deal.name}`}
      className="m-0 grid list-none grid-cols-2 gap-2 p-0 text-sm text-slate-100"
    >
      {deal.credits > 0 ? (
        <li className={`${lineClassName} col-span-2 text-amber-100`}>
          <UiIcon name="credits" className="size-6 text-amber-300" />
          {formatCredits(deal.credits)}
        </li>
      ) : null}
      {deal.resources.map((line) => (
        <li key={line.resource_key} className={lineClassName}>
          <CatalogIcon
            src={resources.iconPath(line.resource_key)}
            family="resource"
            alt=""
            className="size-6 shrink-0 object-contain"
          />
          <span className="min-w-0">
            {formatUnits(line.amount)} {resources.name(line.resource_key)}
          </span>
        </li>
      ))}
    </ul>
  )
}
