import { Trans } from '@lingui/react/macro'
import { stationSecondaryButtonClassName } from '../../../components/styles'
import { SidePanelTitle } from '../../../components/SidePanel'
import type { ReactNode } from 'react'
import type { BuildingPanelData, StationPanelContext } from './types'
import { BuildingConstructionSection } from './construction/BuildingConstructionSection'

type BuildingPanelShellProps = {
  /** For panels that have no content of their own yet. */
  placeholder?: string
  data: Omit<BuildingPanelData, 'factoryJob'>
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
  return (
    <div className="grid grid-cols-1 gap-3">
      <SidePanelTitle>{data.buildingName}</SidePanelTitle>

      {showGoToMap ? (
        <button
          type="button"
          className={stationSecondaryButtonClassName}
          onClick={context.onGoToMap}
        >
          <Trans>Go to Map</Trans>
        </button>
      ) : null}

      {children}

      {placeholder ? <p className="text-sm text-slate-300">{placeholder}</p> : null}

      {context.actionError ? (
        <p className="animate-notice-in text-sm text-rose-300">{context.actionError}</p>
      ) : null}

      <BuildingConstructionSection data={data} context={context} />
    </div>
  )
}
