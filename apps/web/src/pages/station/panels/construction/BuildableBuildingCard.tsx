import { CatalogIcon } from '../../../../components/catalog/CatalogIcon'
import { useCatalog } from '../../../../features/catalog/useCatalog'
import type { BuildableBuildingRow } from '../../../../types/app'
import type { StationPanelContext } from '../types'
import { assessConstructionOrder } from './constructionOrder'
import { ConstructionRequirements } from './ConstructionRequirements'

type BuildableBuildingCardProps = {
  building: BuildableBuildingRow
  slotIndex: number
  context: StationPanelContext
}

/**
 * One building the station can order in an empty slot: its name and icon, what its construction
 * takes, and the build action, which is enabled only when nothing blocks the order.
 */
export function BuildableBuildingCard({
  building,
  slotIndex,
  context,
}: BuildableBuildingCardProps) {
  const { buildings } = useCatalog()
  const assessment = assessConstructionOrder(building, context.inventory, context.buildings)

  return (
    <li
      aria-label={building.name}
      className="grid gap-2 rounded-md border border-slate-300/35 bg-slate-800/75 p-3 text-sm text-slate-100"
    >
      <span className="flex min-w-0 items-center gap-2">
        <CatalogIcon
          src={buildings.iconPath(building.id)}
          family="building"
          alt={`${building.name} icon`}
          className="h-8 w-8 shrink-0 rounded-sm border border-slate-500/40 bg-slate-900/60 object-cover"
        />
        <span className="truncate font-medium">{building.name}</span>
      </span>
      <ConstructionRequirements durationSec={building.durationSec} assessment={assessment} />
      <button
        type="button"
        aria-label={`Build ${building.name}`}
        disabled={context.isActionPending || !assessment.canOrder}
        className="rounded-md border border-slate-300/35 bg-slate-900/70 px-3 py-1.5 text-sm text-slate-100 transition hover:bg-slate-700/80 disabled:cursor-not-allowed disabled:opacity-60"
        onClick={() => {
          void context.onBuildBuilding(slotIndex, building.id)
        }}
      >
        {context.isActionPending ? 'Building...' : 'Build'}
      </button>
    </li>
  )
}
