import type { BuildingPanelProps } from './types'
import { BuildingPanelShell } from './BuildingPanelShell'

export function FusionReactorPanel({ data, context }: BuildingPanelProps) {
  return (
    <BuildingPanelShell
      title="Fusion Reactor"
      placeholder="Fusion reactor controls placeholder."
      data={data}
      context={context}
    />
  )
}
