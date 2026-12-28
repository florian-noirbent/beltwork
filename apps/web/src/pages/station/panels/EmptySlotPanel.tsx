import { SidePanelTitle } from '../../../components/SidePanel'
import { factorySpeedText } from '../../../components/station/stationStatusModel'
import { useCatalog } from '../../../features/catalog/useCatalog'
import type { StationPanelProps } from './types'
import { BlockerNotice } from './construction/BlockerNotice'
import { BuildableBuildingItem } from './construction/BuildableBuildingItem'
import {
  findRunningConstructionJob,
  sortBuildableBuildings,
} from './construction/constructionOrder'
import { EmptyState } from '../../../components/feedback/StateMessages'

type EmptySlotPanelData = {
  slotIndex: number
}

export function EmptySlotPanel({ data, context }: StationPanelProps<EmptySlotPanelData>) {
  const catalog = useCatalog()
  const missingType = context.missingBuildingType
  const runningJob = findRunningConstructionJob(context.buildings)

  return (
    <div className="grid gap-2">
      <SidePanelTitle>Buildable buildings</SidePanelTitle>

      {context.actionError ? (
        <p className="m-0 text-sm text-rose-300">{context.actionError}</p>
      ) : null}

      {missingType === null ? null : (
        <p className="m-0 text-sm text-slate-300">
          Your station has no {catalog.buildings.name(missingType)} yet.
          {missingType === 'radiators' && context.stationStatus !== null
            ? ` ${factorySpeedText(context.stationStatus)}.`
            : ''}
        </p>
      )}

      {/* Once for the list, since a busy queue blocks every building. */}
      {runningJob ? <BlockerNotice blocker={{ kind: 'queue_busy', runningJob }} /> : null}

      {context.buildableBuildings.length > 0 ? (
        <ul aria-label="Buildable buildings" className="-mx-2 my-0 grid list-none p-0">
          {sortBuildableBuildings(context.buildableBuildings, missingType).map((building) => (
            <BuildableBuildingItem
              key={building.id}
              building={building}
              slotIndex={data.slotIndex}
              context={context}
            />
          ))}
        </ul>
      ) : (
        <EmptyState>No buildable buildings available.</EmptyState>
      )}
    </div>
  )
}
