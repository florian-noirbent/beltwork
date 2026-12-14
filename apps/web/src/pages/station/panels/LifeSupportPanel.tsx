import type { BuildingPanelProps } from './types'
import { BuildingPanelShell } from './BuildingPanelShell'

export function LifeSupportPanel({ data, context }: BuildingPanelProps) {
  return (
    <BuildingPanelShell
      title="Life Support"
      placeholder="Life support controls placeholder."
      data={data}
      context={context}
    />
  )
}
