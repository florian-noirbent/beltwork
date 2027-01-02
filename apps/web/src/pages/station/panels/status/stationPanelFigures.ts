import { t } from '@lingui/core/macro'
import { factorySpeedText } from '../../../../components/station/stationStatusModel'
import type { StationStatusRow } from '../../../../types/app'

/** The figures that the life support panel shows. */

/** A `warning` figure is one that slows or stops the station. */
export type PanelFigure = {
  label: string
  value: string
  warning: boolean
}

function figure(label: string, value: string, warning = false): PanelFigure {
  return { label, value, warning }
}

export function lifeSupportFigures(status: StationStatusRow): PanelFigure[] {
  return [
    figure(t`Highest factory level`, String(status.allowedFactoryLevel)),
    figure(
      t`Life support`,
      status.lifeSupportDry ? t`Dry: factories run at their slowest` : t`Supplied`,
      status.lifeSupportDry,
    ),
    figure(t`Factory speed`, factorySpeedText(status), status.slowdownReason !== null),
  ]
}
