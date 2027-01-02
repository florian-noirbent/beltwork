import { t } from '@lingui/core/macro'
import { formatPermille } from '../../../components/station/stationStatusModel'
import type { BuildingPanelProps } from './types'
import { BuildingPanelShell } from './BuildingPanelShell'
import { BurnedResourceList } from './status/BurnedResourceList'
import { PanelGauge } from './status/PanelGauge'

/** See ADR-0007, sections 4 and 6. */
export function FusionReactorPanel({ data, context }: BuildingPanelProps) {
  const status = context.stationStatus
  return (
    <BuildingPanelShell data={data} context={context}>
      {status ? (
        <>
          <PanelGauge
            status={status}
            gaugeId="power"
            note={
              status.power.factorPermille < 1000
                ? t`Power factor: ${formatPermille(status.power.factorPermille)}`
                : null
            }
          />
          <BurnedResourceList resources={status.burnedResources} />
        </>
      ) : null}
    </BuildingPanelShell>
  )
}
