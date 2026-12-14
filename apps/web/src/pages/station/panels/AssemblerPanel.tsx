import type { BuildingPanelProps } from './types'
import { BuildingPanelShell } from './BuildingPanelShell'

export function AssemblerPanel({ data, context }: BuildingPanelProps) {
  return (
    <BuildingPanelShell
      title="Assembler"
      placeholder="Assembler controls placeholder."
      data={data}
      context={context}
    />
  )
}
