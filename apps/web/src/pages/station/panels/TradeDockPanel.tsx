import type { BuildingPanelProps } from './types'
import { BuildingPanelShell } from './BuildingPanelShell'

/**
 * Panel of the Trade Dock, the station building that trades with the NPC hubs (roadmap decision
 * D22, item `P6-07`). It is a stub until `P7-05` shows the station's freighters and their trips, the
 * commission rate and a link to the market.
 */
export function TradeDockPanel({ data, context }: BuildingPanelProps) {
  return (
    <BuildingPanelShell
      placeholder="Freighters and trade trips placeholder."
      data={data}
      context={context}
    />
  )
}
