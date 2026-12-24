import type { BuildingPanelProps } from './types'
import { BuildingPanelShell } from './BuildingPanelShell'
import { PanelFigureList } from './status/PanelFigureList'
import { heatFigures } from './status/stationPanelFigures'

/** See ADR-0007, section 5. */
export function RadiatorsPanel({ data, context }: BuildingPanelProps) {
  const status = context.stationStatus
  return (
    <BuildingPanelShell data={data} context={context}>
      {status ? <PanelFigureList title="Heat" figures={heatFigures(status)} /> : null}
    </BuildingPanelShell>
  )
}
