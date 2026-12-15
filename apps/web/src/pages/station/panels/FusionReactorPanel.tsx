import type { BuildingPanelProps } from './types'
import { BuildingPanelShell } from './BuildingPanelShell'

export function FusionReactorPanel({ data, context }: BuildingPanelProps) {
  return (
    <BuildingPanelShell
      placeholder="Fusion reactor controls placeholder."
      data={data}
      context={context}
    />
  )
}
