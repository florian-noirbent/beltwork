import type { BuildingPanelProps } from './types'
import { BuildingPanelShell } from './BuildingPanelShell'
import { BurnedResourceList } from './status/BurnedResourceList'
import { PanelFigureList } from './status/PanelFigureList'
import { lifeSupportFigures } from './status/stationPanelFigures'

/**
 * Life support: the highest factory level it allows, whether it is dry, which holds the factories
 * at their slowest, and the water the station burns (ADR-0007, sections 6 and 7). The next level
 * shows the factory level it allows.
 */
export function LifeSupportPanel({ data, context }: BuildingPanelProps) {
  const status = context.stationStatus
  return (
    <BuildingPanelShell data={data} context={context}>
      {status ? (
        <>
          <PanelFigureList title="Life support" figures={lifeSupportFigures(status)} />
          <BurnedResourceList resources={status.burnedResources} />
        </>
      ) : null}
    </BuildingPanelShell>
  )
}
