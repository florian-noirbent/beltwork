import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useId } from 'react'
import { CatalogIcon } from '../../../../components/catalog/CatalogIcon'
import { useCatalog } from '../../../../features/catalog/useCatalog'
import type { BuildableBuildingRow } from '../../../../types/app'
import type { StationPanelContext } from '../types'
import { BlockerNotice } from './BlockerNotice'
import { assessConstructionOrder, formatConstructionDuration } from './constructionOrder'
import { CostList } from './CostList'

type BuildableBuildingItemProps = {
  building: BuildableBuildingRow
  slotIndex: number
  context: StationPanelContext
}

/**
 * One building of the list, which a click anywhere on it builds. The button lies under the content
 * and not around it, since a button may not hold a list.
 */
export function BuildableBuildingItem({
  building,
  slotIndex,
  context,
}: BuildableBuildingItemProps) {
  const { buildings } = useCatalog()
  const detailsId = useId()
  const assessment = assessConstructionOrder(building, context.inventory, context)
  const unmetPrerequisites = assessment.blockers.find(
    (blocker) => blocker.kind === 'prerequisites_not_met',
  )
  const { joinsQueue } = assessment
  const isDisabled = context.isActionPending || !assessment.canOrder

  return (
    <li
      aria-label={building.name}
      className="bw-press-card relative py-1.5 text-sm not-first:before:absolute not-first:before:top-0 not-first:before:left-1/2 not-first:before:h-px not-first:before:w-16 not-first:before:-translate-x-1/2 not-first:before:bg-slate-300/25"
    >
      <button
        type="button"
        aria-label={joinsQueue ? t`Add ${building.name} to the queue` : t`Build ${building.name}`}
        aria-describedby={detailsId}
        data-guide={`build:${building.id}`}
        disabled={isDisabled}
        className="absolute inset-x-0 inset-y-1 cursor-pointer rounded-lg transition hover:bg-sky-400/10 active:bg-sky-400/20 disabled:cursor-not-allowed disabled:bg-transparent"
        onClick={() => {
          void context.onBuildBuilding(slotIndex, building.id, joinsQueue)
        }}
      />
      <div id={detailsId} className="pointer-events-none relative grid gap-1.5 px-2 py-1">
        <div className="flex items-center gap-2">
          <CatalogIcon
            src={buildings.iconPath(building.id)}
            family="building"
            alt={t`${building.name} icon`}
            className={`h-8 w-8 shrink-0 bw-icon-tile ${isDisabled ? 'opacity-60' : ''}`}
          />
          <span
            className={`min-w-0 flex-1 leading-tight font-medium ${isDisabled ? 'text-slate-300' : 'text-sky-50'}`}
          >
            {building.name}
          </span>
          <span className="shrink-0 text-xs text-slate-300">
            <span className="sr-only">
              <Trans>Duration:</Trans>{' '}
            </span>
            {formatConstructionDuration(building.durationSec)}
          </span>
        </div>
        {unmetPrerequisites ? (
          <BlockerNotice blocker={unmetPrerequisites} />
        ) : (
          <CostList lines={assessment.costLines} />
        )}
      </div>
    </li>
  )
}
