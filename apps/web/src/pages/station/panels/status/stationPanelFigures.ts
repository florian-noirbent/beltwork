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
    figure('Highest factory level', String(status.allowedFactoryLevel)),
    figure(
      'Life support',
      status.lifeSupportDry ? 'Dry: factories run at their slowest' : 'Supplied',
      status.lifeSupportDry,
    ),
    figure('Factory speed', factorySpeedText(status), status.slowdownReason !== null),
  ]
}
