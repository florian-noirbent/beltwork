import type { BuildingLevelEffectKind, StationFactorySlowdownReason } from '@beltwork/contracts'
import type { BuildingLevelEffectRow, StationStatusRow } from '../../types/app'

/**
 * Pure helpers that turn the station status of the snapshot (ADR-0007, roadmap item `P4-06`) into
 * what the status bar and the building panels show: the figures in the units a player reads (kW,
 * heat units per second, m³), the three gauges, and the effect of a next level. The API sends
 * whole watts, thousandths of a heat unit per second and whole cubic centimetres, so nothing here
 * computes a rule: it only changes units and words.
 */

const WATTS_PER_KILOWATT = 1000
const MILLI_HPS_PER_HPS = 1000
const CUBIC_CENTIMETRES_PER_CUBIC_METRE = 1_000_000
const PERMILLE = 1000
/** Milliseconds in one hour, over the millionths of a unit in one unit. */
const MILLIONTHS_PER_MS_TO_UNITS_PER_HOUR = 3_600_000 / 1_000_000

const oneDecimal = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 })
const twoDecimals = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })

/** @returns A power in kW with at most one decimal, such as `153.6 kW`. */
export function formatPowerW(watts: number): string {
  return `${oneDecimal.format(watts / WATTS_PER_KILOWATT)} kW`
}

/** @returns A heat in heat units per second with at most two decimals, such as `4.25 hps`. */
export function formatHeatMhps(mhps: number): string {
  return `${twoDecimals.format(mhps / MILLI_HPS_PER_HPS)} hps`
}

/** @returns A volume in m³ with at most one decimal, such as `60 m³`. */
export function formatVolumeCm3(cm3: number): string {
  return `${oneDecimal.format(cm3 / CUBIC_CENTIMETRES_PER_CUBIC_METRE)} m³`
}

/** @returns A factor in thousandths as a percentage with at most one decimal, such as `80.7%`. */
export function formatPermille(permille: number): string {
  return `${oneDecimal.format((permille / PERMILLE) * 100)}%`
}

/**
 * @param rateMillionthsPerMs A burn rate of the status, in millionths of a unit per millisecond.
 * @returns The units burned in one hour, such as `288` for 80.
 */
export function burnRateUnitsPerHour(rateMillionthsPerMs: number): number {
  return rateMillionthsPerMs * MILLIONTHS_PER_MS_TO_UNITS_PER_HOUR
}

/** How a gauge reads: within its limit, slowing the factories, or over the storage capacity. */
export type GaugeTone = 'ok' | 'warning' | 'alert'

/** One of the three gauges of the status bar. */
export type StationGauge = {
  /** `Power`, `Heat` or `Storage`. */
  name: string
  /** What fills the gauge against its limit, such as `35 kW of 120 kW`. */
  text: string
  /** The share of the limit in use, from 0 to 1 for the bar; a larger load fills it. */
  fill: number
  tone: GaugeTone
}

/** `used / limit`, 0 when nothing is used, and 1 (full) when something is used without a limit. */
function share(used: number, limit: number): number {
  if (used <= 0) {
    return 0
  }
  return limit <= 0 ? 1 : Math.min(1, used / limit)
}

/**
 * The three gauges of the status bar (MVP acceptance criterion 11): demand against generation,
 * heat produced against dissipation, and storage use against capacity. Power and heat warn while
 * their factor is below full speed; storage alerts while the station is over capacity, which stops
 * factory cycles and mining launches.
 *
 * @param status The status of the snapshot.
 * @returns The power, heat and storage gauges, in that order.
 */
export function stationGauges(status: StationStatusRow): StationGauge[] {
  const { power, heat, storage } = status
  return [
    {
      name: 'Power',
      text: `${formatPowerW(power.demandW)} of ${formatPowerW(power.generationW)}`,
      fill: share(power.demandW, power.generationW),
      tone: power.factorPermille < PERMILLE ? 'warning' : 'ok',
    },
    {
      name: 'Heat',
      text: `${formatHeatMhps(heat.productionMhps)} of ${formatHeatMhps(heat.dissipationMhps)}`,
      fill: share(heat.productionMhps, heat.dissipationMhps),
      tone: heat.factorPermille < PERMILLE ? 'warning' : 'ok',
    },
    {
      name: 'Storage',
      text: `${formatVolumeCm3(storage.usedCm3)} of ${formatVolumeCm3(storage.capacityCm3)}`,
      fill: share(storage.usedCm3, storage.capacityCm3),
      tone: storage.overCapacity ? 'alert' : 'ok',
    },
  ]
}

/** What each slowdown reason means, in a few words (ADR-0007, section 7). */
export const slowdownReasonLabels: Record<StationFactorySlowdownReason, string> = {
  low_power: 'low power',
  too_hot: 'too hot',
  no_water: 'life support has no water',
}

/**
 * The speed line of the status bar: the station efficiency factor and, below full speed, its
 * reason.
 *
 * @example
 * factorySpeedText({ efficiencyPermille: 807, slowdownReason: 'too_hot', ... })
 * // 'Factories at 80.7% speed: too hot'
 *
 * @param status The status of the snapshot.
 * @returns The line.
 */
export function factorySpeedText(
  status: Pick<StationStatusRow, 'efficiencyPermille' | 'slowdownReason'>,
): string {
  if (status.slowdownReason === null) {
    return 'Factories at full speed'
  }
  return `Factories at ${formatPermille(status.efficiencyPermille)} speed: ${slowdownReasonLabels[status.slowdownReason]}`
}

/** The name and the unit format of each effect kind of a next level. */
const levelEffectFormats: Record<
  BuildingLevelEffectKind,
  { label: string; format: (value: number) => string }
> = {
  power_generation_w: { label: 'Power generation (with water)', format: formatPowerW },
  heat_dissipation_mhps: { label: 'Heat dissipation', format: formatHeatMhps },
  storage_capacity_cm3: { label: 'Storage capacity', format: formatVolumeCm3 },
  factory_level_gate: { label: 'Highest factory level', format: (level) => String(level) },
  rig_cargo_units: { label: 'Cargo per rig', format: (units) => `${String(units)} units` },
}

/** One line of the effect of a next level, ready to show. */
export type LevelEffectLine = {
  kind: BuildingLevelEffectKind
  label: string
  current: string
  next: string
}

/**
 * The effect of a next level in the panels' words and units.
 *
 * @example
 * levelEffectLine({ kind: 'power_generation_w', current: 120_000, next: 153_600 })
 * // { kind, label: 'Power generation (with water)', current: '120 kW', next: '153.6 kW' }
 *
 * @param effect An effect of the snapshot's next level.
 * @returns Its label and its two values, formatted.
 */
export function levelEffectLine(effect: BuildingLevelEffectRow): LevelEffectLine {
  const { label, format } = levelEffectFormats[effect.kind]
  return { kind: effect.kind, label, current: format(effect.current), next: format(effect.next) }
}
