import { t } from '@lingui/core/macro'
import type { BuildingLevelEffectKind, StationFactorySlowdownReason } from '@beltwork/contracts'
import type { BuildingLevelEffectRow, StationStatusRow } from '../../types/app'
import { formatPercent, numberFormat } from '../../i18n/format'

/**
 * Turns the station status of the snapshot (ADR-0007) into the figures and words that the status
 * bar and the building panels show. Nothing here computes a rule.
 */

const WATTS_PER_KILOWATT = 1000
const MILLI_HPS_PER_HPS = 1000
const CUBIC_CENTIMETRES_PER_CUBIC_METRE = 1_000_000
const PERMILLE = 1000
/** Milliseconds in one hour, over the millionths of a unit in one unit. */
const MILLIONTHS_PER_MS_TO_UNITS_PER_HOUR = 3_600_000 / 1_000_000

const oneDecimal = numberFormat({ maximumFractionDigits: 1 })
const wholeNumber = numberFormat({ maximumFractionDigits: 0 })
const twoDecimals = numberFormat({ maximumFractionDigits: 2 })

/** At most one decimal, such as `153.6 kW`. */
export function formatPowerW(watts: number): string {
  return t`${oneDecimal.format(watts / WATTS_PER_KILOWATT)} kW`
}

/** In heat units per second with at most two decimals, such as `4.25 hps`. */
export function formatHeatMhps(mhps: number): string {
  return t`${twoDecimals.format(mhps / MILLI_HPS_PER_HPS)} hps`
}

/** In m³ with at most one decimal, such as `60 m³`. */
export function formatVolumeCm3(cm3: number): string {
  return t`${oneDecimal.format(cm3 / CUBIC_CENTIMETRES_PER_CUBIC_METRE)} m³`
}

/** As a percentage with at most one decimal, such as `80.7%`. */
export function formatPermille(permille: number): string {
  return formatPercent(permille / PERMILLE, 1)
}

/** Such as `288` for 80. */
export function burnRateUnitsPerHour(rateMillionthsPerMs: number): number {
  return rateMillionthsPerMs * MILLIONTHS_PER_MS_TO_UNITS_PER_HOUR
}

export type GaugeTone = 'ok' | 'warning' | 'alert'

export type StationGauge = {
  id: 'power' | 'heat' | 'storage'
  name: string
  /** Such as `35 kW of 120 kW`. */
  text: string
  /** The same figures for a narrow gauge, such as `35 / 120 kW`. */
  shortText: string
  fill: number
  tone: GaugeTone
}

/** Such as `16.5 / 120 kW`. A figure of three digits or more loses its decimals. */
function shortGaugeText(used: number, limit: number, unit: string): string {
  const format = (value: number) =>
    value >= 100 ? wholeNumber.format(value) : oneDecimal.format(value)
  return `${format(used)} / ${format(limit)} ${unit}`
}

/** 1 (full) when something is used without a limit. */
function share(used: number, limit: number): number {
  if (used <= 0) {
    return 0
  }
  return limit <= 0 ? 1 : Math.min(1, used / limit)
}

/**
 * Power and heat warn while their factor is below full speed. Storage alerts while the station is
 * over capacity, which stops factory cycles and mining launches.
 */
export function stationGauges(status: StationStatusRow): StationGauge[] {
  const { power, heat, storage } = status
  return [
    {
      id: 'power',
      name: t`Power`,
      text: t`${formatPowerW(power.demandW)} of ${formatPowerW(power.generationW)}`,
      shortText: shortGaugeText(
        power.demandW / WATTS_PER_KILOWATT,
        power.generationW / WATTS_PER_KILOWATT,
        'kW',
      ),
      fill: share(power.demandW, power.generationW),
      tone: power.factorPermille < PERMILLE ? 'warning' : 'ok',
    },
    {
      id: 'heat',
      name: t`Heat`,
      text: t`${formatHeatMhps(heat.productionMhps)} of ${formatHeatMhps(heat.dissipationMhps)}`,
      shortText: shortGaugeText(
        heat.productionMhps / MILLI_HPS_PER_HPS,
        heat.dissipationMhps / MILLI_HPS_PER_HPS,
        'hps',
      ),
      fill: share(heat.productionMhps, heat.dissipationMhps),
      tone: heat.factorPermille < PERMILLE ? 'warning' : 'ok',
    },
    {
      id: 'storage',
      name: t`Storage`,
      text: t`${formatVolumeCm3(storage.usedCm3)} of ${formatVolumeCm3(storage.capacityCm3)}`,
      shortText: shortGaugeText(
        storage.usedCm3 / CUBIC_CENTIMETRES_PER_CUBIC_METRE,
        storage.capacityCm3 / CUBIC_CENTIMETRES_PER_CUBIC_METRE,
        'm³',
      ),
      fill: share(storage.usedCm3, storage.capacityCm3),
      tone: storage.overCapacity ? 'alert' : 'ok',
    },
  ]
}

/** See ADR-0007, section 7. */
const slowdownReasonLabels: Record<StationFactorySlowdownReason, string> = {
  low_power: t`low power`,
  too_hot: t`too hot`,
  no_water: t`life support has no water`,
}

/** The efficiency factor and, below full speed, its reason. */
export function factorySpeedText(
  status: Pick<StationStatusRow, 'efficiencyPermille' | 'slowdownReason'>,
): string {
  if (status.slowdownReason === null) {
    return t`Factories at full speed`
  }
  return t`Factories at ${formatPermille(status.efficiencyPermille)} speed: ${slowdownReasonLabels[status.slowdownReason]}`
}

const levelEffectFormats: Record<
  BuildingLevelEffectKind,
  { label: string; format: (value: number) => string }
> = {
  power_generation_w: { label: t`Power generation (with water)`, format: formatPowerW },
  heat_dissipation_mhps: { label: t`Heat dissipation`, format: formatHeatMhps },
  storage_capacity_cm3: { label: t`Storage capacity`, format: formatVolumeCm3 },
  factory_level_gate: { label: t`Highest factory level`, format: (level) => String(level) },
  rig_cargo_units: { label: t`Cargo per rig`, format: (units) => t`${String(units)} units` },
  drift_speed_units_per_hour: {
    label: t`Drift speed`,
    format: (units) => t`${String(units)} units per hour`,
  },
}

type LevelEffectLine = {
  kind: BuildingLevelEffectKind
  label: string
  current: string
  next: string
}

export function levelEffectLine(effect: BuildingLevelEffectRow): LevelEffectLine {
  const { label, format } = levelEffectFormats[effect.kind]
  return { kind: effect.kind, label, current: format(effect.current), next: format(effect.next) }
}
