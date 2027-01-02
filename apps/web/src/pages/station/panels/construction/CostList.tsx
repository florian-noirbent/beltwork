import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { CatalogIcon } from '../../../../components/catalog/CatalogIcon'
import { useCatalog } from '../../../../features/catalog/useCatalog'
import type { CostLine } from './constructionOrder'
import { EmptyState } from '../../../../components/feedback/StateMessages'
import { numberFormat } from '../../../../i18n/format'

const amountFormat = numberFormat()

type CostListProps = {
  lines: CostLine[]
}

export function CostList({ lines }: CostListProps) {
  const { resources } = useCatalog()

  if (lines.length === 0) {
    return (
      <EmptyState size="xs">
        <Trans>No resource cost.</Trans>
      </EmptyState>
    )
  }

  return (
    <ul aria-label={t`Cost`} className="m-0 grid list-none gap-1 p-0">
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
                alt={t`${name} icon`}
                className="h-5 w-5 shrink-0 bw-icon-tile"
              />
              <span className="min-w-0 leading-tight">{name}</span>
            </span>
            <span
              className={`shrink-0 font-medium ${isShort ? 'text-rose-300' : 'text-emerald-200'}`}
            >
              {amountFormat.format(line.owned)} / {amountFormat.format(line.amount)}
              {isShort ? ` ${t`(${amountFormat.format(line.shortfall)} missing)`}` : null}
            </span>
          </li>
        )
      })}
    </ul>
  )
}
