import {
  factorySpeedText,
  formatHeatMhps,
  formatPermille,
  formatPowerW,
  formatVolumeCm3,
} from '../../../../components/station/stationStatusModel'
import type { StationStatusRow } from '../../../../types/app'

/**
 * The figures that the reactor, radiators, life support and storage panels show (roadmap item
 * `P4-06`), from the station status of the snapshot. Each panel shows the balance its building
 * acts on, so the player sees what an upgrade would fix.
 */

/** One figure of a panel. A `warning` figure is one that slows or stops the station. */
export type PanelFigure = {
  label: string
  value: string
  warning: boolean
}

function figure(label: string, value: string, warning = false): PanelFigure {
  return { label, value, warning }
}

/**
 * Generation against demand and the power factor (ADR-0007, section 4). A dry reactor generates
 * only its baseline, which the generation shows; the panel's burned resources say it is dry.
 */
export function powerFigures(status: StationStatusRow): PanelFigure[] {
  const { power } = status
  return [
    figure('Generation', formatPowerW(power.generationW)),
    figure('Demand', formatPowerW(power.demandW)),
    figure('Power factor', formatPermille(power.factorPermille), power.factorPermille < 1000),
  ]
}

/** Heat produced against dissipation and the heat factor (ADR-0007, section 5). */
export function heatFigures(status: StationStatusRow): PanelFigure[] {
  const { heat } = status
  return [
    figure('Heat produced', formatHeatMhps(heat.productionMhps)),
    figure('Dissipation', formatHeatMhps(heat.dissipationMhps)),
    figure('Heat factor', formatPermille(heat.factorPermille), heat.factorPermille < 1000),
  ]
}

/** The life support gate and whether life support holds the factories at the floor. */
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

/** Storage use against capacity (ADR-0007, section 8). */
export function storageFigures(status: StationStatusRow): PanelFigure[] {
  const { storage } = status
  return [
    figure('Used', formatVolumeCm3(storage.usedCm3), storage.overCapacity),
    figure('Capacity', formatVolumeCm3(storage.capacityCm3)),
    figure(
      'State',
      storage.overCapacity
        ? 'Over capacity: factories wait and no rig launches'
        : 'Within capacity',
      storage.overCapacity,
    ),
  ]
}
