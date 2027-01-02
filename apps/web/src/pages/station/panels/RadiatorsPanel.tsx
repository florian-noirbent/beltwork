import { factorySpeedText } from '../../../components/station/stationStatusModel'
import type { BuildingPanelProps } from './types'
import { BuildingPanelShell } from './BuildingPanelShell'
import { PanelGauge } from './status/PanelGauge'

/**
 * See ADR-0007, section 5. The factory speed always shows here, since a touch screen has no other
 * place for it: the heat gauge of the status bar says it in a tooltip.
 */
export function RadiatorsPanel({ data, context }: BuildingPanelProps) {
  const status = context.stationStatus
  return (
    <BuildingPanelShell data={data} context={context}>
      {status ? (
        <PanelGauge
          status={status}
          gaugeId="heat"
          note={factorySpeedText(status)}
          isNoteWarning={status.slowdownReason !== null}
        />
      ) : null}
    </BuildingPanelShell>
  )
}
