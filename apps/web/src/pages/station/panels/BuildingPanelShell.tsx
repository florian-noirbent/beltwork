import type { ReactNode } from 'react'
import type { BuildingPanelData, StationPanelContext } from './types'

/**
 * Frame shared by every building panel: the building's name (from the catalog), slot, level and
 * status, the panel's own content, and the upgrade action.
 */
type BuildingPanelShellProps = {
  /** A line of text under the panel's content, for panels that have no content of their own yet. */
  placeholder?: string
  data: Pick<BuildingPanelData, 'buildingId' | 'buildingName' | 'slotIndex' | 'level' | 'status'>
  context: StationPanelContext
  showGoToMap?: boolean
  children?: ReactNode
}

export function BuildingPanelShell({
  placeholder,
  data,
  context,
  showGoToMap = false,
  children,
}: BuildingPanelShellProps) {
  const isUpgrading = data.status === 'upgrading'
  const isUpgradeDisabled = context.isActionPending || isUpgrading

  return (
    <div className="grid gap-3">
      <h3 className="text-lg text-sky-100">{data.buildingName}</h3>
      <div className="rounded-md border border-slate-400/30 bg-slate-900/55 p-3 text-sm text-slate-200">
        <p className="m-0">Slot: {data.slotIndex}</p>
        <p className="m-0">Level: {data.level}</p>
        <p className="m-0">Status: {data.status}</p>
      </div>

      {children}

      {placeholder ? <p className="text-sm text-slate-300">{placeholder}</p> : null}

      {context.actionError ? <p className="text-sm text-red-300">{context.actionError}</p> : null}

      <div className="grid gap-2 sm:grid-cols-2">
        <button
          type="button"
          disabled={isUpgradeDisabled}
          className="rounded-md border border-slate-300/35 bg-slate-800/75 px-3 py-2 text-sm text-slate-100 transition hover:bg-slate-700/80 disabled:cursor-not-allowed disabled:opacity-60"
          onClick={() => {
            void context.onUpgradeBuilding(data.buildingId)
          }}
        >
          {isUpgradeDisabled ? 'Upgrading...' : 'Upgrade'}
        </button>

        {showGoToMap ? (
          <button
            type="button"
            className="rounded-md border border-slate-300/35 bg-slate-800/75 px-3 py-2 text-sm text-slate-100 transition hover:bg-slate-700/80"
            onClick={context.onGoToMap}
          >
            Go to Map
          </button>
        ) : null}
      </div>
    </div>
  )
}
