import type { StationPanelProps } from './types'
import { BuildableBuildingCard } from './construction/BuildableBuildingCard'
import { EmptyState } from '../../../components/feedback/StateMessages'

type EmptySlotPanelData = {
  slotIndex: number
}

export function EmptySlotPanel({ data, context }: StationPanelProps<EmptySlotPanelData>) {
  return (
    <div className="grid gap-3">
      <h3 className="text-lg text-sky-100">Empty slot #{data.slotIndex}</h3>
      <div className="rounded-md border border-slate-400/30 bg-slate-900/55 p-3 text-sm text-slate-200">
        <p className="m-0">Buildable buildings</p>
      </div>

      {context.actionError ? <p className="text-sm text-rose-300">{context.actionError}</p> : null}

      {context.buildableBuildings.length > 0 ? (
        <ul aria-label="Buildable buildings" className="m-0 grid list-none gap-2 p-0">
          {context.buildableBuildings.map((building) => (
            <BuildableBuildingCard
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
