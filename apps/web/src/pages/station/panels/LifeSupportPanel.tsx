import { t } from '@lingui/core/macro'
import type { BuildingPanelProps } from './types'
import { BuildingPanelShell } from './BuildingPanelShell'
import { BurnedResourceList } from './status/BurnedResourceList'
import { PanelFigureList } from './status/PanelFigureList'
import { lifeSupportFigures } from './status/stationPanelFigures'

/** See ADR-0007, sections 6 and 7. */
export function LifeSupportPanel({ data, context }: BuildingPanelProps) {
  const status = context.stationStatus
  return (
    <BuildingPanelShell data={data} context={context}>
      {status ? (
        <>
          <PanelFigureList title={t`Life support`} figures={lifeSupportFigures(status)} />
          <BurnedResourceList resources={status.burnedResources} />
        </>
      ) : null}
    </BuildingPanelShell>
  )
}
