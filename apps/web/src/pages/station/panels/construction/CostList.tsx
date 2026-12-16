import { CatalogIcon } from '../../../../components/catalog/CatalogIcon'
import { useCatalog } from '../../../../features/catalog/useCatalog'
import type { CostLine } from './constructionOrder'
import { EmptyState } from '../../../../components/feedback/StateMessages'

const amountFormat = new Intl.NumberFormat('en-US')

type CostListProps = {
  /** The cost, line by line, with what the station holds (`toCostLines`). */
  lines: CostLine[]
}

/**
 * A construction cost: each resource with its catalog name and icon, the units the station holds
 * and the units it takes. A line the station cannot pay is marked and says how many units are
 * missing.
 */
export function CostList({ lines }: CostListProps) {
  const { resources } = useCatalog()

  if (lines.length === 0) {
    return <EmptyState size="xs">No resource cost.</EmptyState>
  }

  return (
    <ul aria-label="Cost" className="m-0 grid list-none gap-1 p-0">
      {lines.map((line) => {
        const name = resources.name(line.resourceKey)
        const isShort = line.shortfall > 0
        return (
          <li
            key={line.resourceKey}
            data-affordable={!isShort}
            className="flex items-center justify-between gap-2 text-xs"
          >
            <span className="flex min-w-0 items-center gap-2 text-slate-200">
              <CatalogIcon
                src={resources.iconPath(line.resourceKey)}
                family="resource"
                alt={`${name} icon`}
                className="h-5 w-5 shrink-0 rounded-sm border border-slate-500/40 bg-slate-900/60 object-cover"
              />
              <span className="truncate">{name}</span>
            </span>
            <span className={isShort ? 'font-medium text-red-300' : 'font-medium text-emerald-200'}>
              {amountFormat.format(line.owned)} / {amountFormat.format(line.amount)}
              {isShort ? ` (${amountFormat.format(line.shortfall)} missing)` : null}
            </span>
          </li>
        )
      })}
    </ul>
  )
}
