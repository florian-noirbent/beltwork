import type { BuildingPanelProps } from './types'
import { BuildingPanelShell } from './BuildingPanelShell'

export function ScannerSurveyPanel({ data, context }: BuildingPanelProps) {
  return (
    <BuildingPanelShell
      placeholder="Scanner and survey controls placeholder."
      data={data}
      context={context}
      showGoToMap
    />
  )
}
