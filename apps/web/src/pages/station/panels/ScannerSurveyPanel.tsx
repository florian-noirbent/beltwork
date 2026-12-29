import type { BuildingPanelProps } from './types'
import { BuildingPanelShell } from './BuildingPanelShell'

export function ScannerSurveyPanel({ data, context }: BuildingPanelProps) {
  return <BuildingPanelShell data={data} context={context} showGoToMap />
}
