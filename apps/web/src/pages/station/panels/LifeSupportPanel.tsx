import type { BuildingPanelProps } from './types'
import { BuildingPanelShell } from './BuildingPanelShell'

export function LifeSupportPanel({ data, context }: BuildingPanelProps) {
  return (
    <BuildingPanelShell
      placeholder="Life support controls placeholder."
      data={data}
      context={context}
    />
  )
}
