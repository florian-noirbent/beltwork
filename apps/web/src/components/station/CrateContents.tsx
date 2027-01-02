import { t } from '@lingui/core/macro'
import { useCatalog } from '../../features/catalog/useCatalog'
import type { ResourceAmountRow } from '../../types/app'
import { CatalogIcon } from '../catalog/CatalogIcon'
import { numberFormat } from '../../i18n/format'

const amountFormat = numberFormat()

/** The goods of a help crate, side by side. */
export function CrateContents({ resources }: { resources: readonly ResourceAmountRow[] }) {
  const catalog = useCatalog()
  return (
    <ul aria-label={t`Contents`} className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0">
      {resources.map(({ resourceKey, amount }) => (
        <li key={resourceKey} className="flex items-center gap-2">
          <CatalogIcon
            src={catalog.resources.iconPath(resourceKey)}
            family="resource"
            alt=""
            className="size-7 shrink-0 bw-icon-tile"
          />
          <span>
            <span className="font-medium text-slate-50 tabular-nums">
              {amountFormat.format(amount)}
            </span>{' '}
            {catalog.resources.name(resourceKey)}
          </span>
        </li>
      ))}
    </ul>
  )
}
