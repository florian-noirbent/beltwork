import { SidePanelTitle } from '../../../components/SidePanel'
import { factorySpeedText } from '../../../components/station/stationStatusModel'
import { useCatalog } from '../../../features/catalog/useCatalog'
import type { StationPanelProps } from './types'
import { BlockerNotice } from './construction/BlockerNotice'
import { BuildableBuildingItem } from './construction/BuildableBuildingItem'
import { constructionLineState, sortBuildableBuildings } from './construction/constructionOrder'
import { WaitingBuildList } from './construction/WaitingBuildList'
import { EmptyState } from '../../../components/feedback/StateMessages'

type EmptySlotPanelData = {
  slotIndex: number
}

export function EmptySlotPanel({ data, context }: StationPanelProps<EmptySlotPanelData>) {
  const catalog = useCatalog()
  const missingType = context.missingBuildingType
  const line = constructionLineState(context)
  const reservedBy = context.constructionQueue.jobs.find((job) => job.slotIndex === data.slotIndex)

  if (reservedBy) {
    return (
      <div className="grid gap-2">
        <SidePanelTitle>{catalog.buildings.name(reservedBy.buildingType)}</SidePanelTitle>
        <p className="m-0 text-sm text-slate-300">
          This slot is reserved: the construction waits in the queue.
        </p>
        {context.actionError ? (
          <p className="m-0 animate-notice-in text-sm text-rose-300">{context.actionError}</p>
        ) : null}
        <WaitingBuildList context={context} />
      </div>
    )
  }

  return (
    <div className="grid gap-2">
      <SidePanelTitle>Buildable buildings</SidePanelTitle>

      {context.actionError ? (
        <p className="m-0 animate-notice-in text-sm text-rose-300">{context.actionError}</p>
      ) : null}

      {missingType === null ? null : (
        <p className="m-0 text-sm text-slate-300">
          Your station has no {catalog.buildings.name(missingType)} yet.
          {missingType === 'radiators' && context.stationStatus !== null
            ? ` ${factorySpeedText(context.stationStatus)}.`
            : ''}
        </p>
      )}

      {/* Once for the list, since the line is the same for every building. */}
      {line.blocker ? <BlockerNotice blocker={line.blocker} /> : null}
      {line.joinsQueue ? (
        <p className="m-0 text-xs text-sky-200">
          A job is running. What you pick now is added to the queue.
        </p>
      ) : null}
      <WaitingBuildList context={context} />

      {context.buildableBuildings.length > 0 ? (
        <ul aria-label="Buildable buildings" className="bw-stagger -mx-2 my-0 grid list-none p-0">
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
