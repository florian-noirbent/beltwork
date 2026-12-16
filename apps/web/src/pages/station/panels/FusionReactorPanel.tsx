import type { BuildingPanelProps } from './types'
import { BuildingPanelShell } from './BuildingPanelShell'
import { BurnedResourceList } from './status/BurnedResourceList'
import { PanelFigureList } from './status/PanelFigureList'
import { powerFigures } from './status/stationPanelFigures'

/**
 * The fusion reactor: the station's generation against its demand and the power factor, and the
 * water it burns (ADR-0007, sections 4 and 6). The next level shows the generation it adds.
 */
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
