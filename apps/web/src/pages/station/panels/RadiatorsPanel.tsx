import type { BuildingPanelProps } from './types'
import { BuildingPanelShell } from './BuildingPanelShell'

export function RadiatorsPanel({ data, context }: BuildingPanelProps) {
  return (
    <BuildingPanelShell
      title="Radiators"
      placeholder="Radiator controls placeholder."
      data={data}
      context={context}
    />
  )
}
