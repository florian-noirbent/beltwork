import type { BuildingPanelProps } from './types'
import { BuildingPanelShell } from './BuildingPanelShell'

export function RadiatorsPanel({ data, context }: BuildingPanelProps) {
  return (
    <BuildingPanelShell
      placeholder="Radiator controls placeholder."
      data={data}
      context={context}
    />
  )
}
