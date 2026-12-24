import type { BuildingPanelProps } from './types'
import { BuildingPanelShell } from './BuildingPanelShell'
import { BurnedResourceList } from './status/BurnedResourceList'
import { PanelFigureList } from './status/PanelFigureList'
import { powerFigures } from './status/stationPanelFigures'

/** See ADR-0007, sections 4 and 6. */
export function FusionReactorPanel({ data, context }: BuildingPanelProps) {
  const status = context.stationStatus
  return (
    <BuildingPanelShell data={data} context={context}>
      {status ? (
        <>
          <PanelFigureList title="Power" figures={powerFigures(status)} />
          <BurnedResourceList resources={status.burnedResources} />
        </>
      ) : null}
    </BuildingPanelShell>
  )
}
