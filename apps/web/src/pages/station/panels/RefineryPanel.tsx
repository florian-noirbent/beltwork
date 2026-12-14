import type { BuildingPanelProps } from './types'
import { BuildingPanelShell } from './BuildingPanelShell'

export function RefineryPanel({ data, context }: BuildingPanelProps) {
  return (
    <BuildingPanelShell
      title="Refinery"
      placeholder="Refinery controls placeholder."
      data={data}
      context={context}
    />
  )
}
