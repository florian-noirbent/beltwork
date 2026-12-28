import { SidePanelTitle } from '../../../components/SidePanel'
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
  const runningJob = findRunningConstructionJob(context.buildings)

  return (
    <div className="grid gap-2">
      <SidePanelTitle>Buildable buildings</SidePanelTitle>

      {context.actionError ? (
        <p className="m-0 text-sm text-rose-300">{context.actionError}</p>
      ) : null}

      {/* Once for the list, since a busy queue blocks every building. */}
      {runningJob ? <BlockerNotice blocker={{ kind: 'queue_busy', runningJob }} /> : null}

      {context.buildableBuildings.length > 0 ? (
        <ul aria-label="Buildable buildings" className="-mx-2 my-0 grid list-none p-0">
          {sortBuildableBuildings(context.buildableBuildings).map((building) => (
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
