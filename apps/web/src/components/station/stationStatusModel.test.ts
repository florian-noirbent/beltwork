import { describe, expect, it } from 'vitest'
import { buildStationStatusRow } from '../../test/fixtures/stationRows'
import {
  burnRateUnitsPerHour,
  factorySpeedText,
  formatHeatMhps,
  formatPermille,
  formatPowerW,
  formatVolumeCm3,
  levelEffectLine,
  stationGauges,
} from './stationStatusModel'

describe('unit formats', () => {
  it('shows watts as kW, mhps as hps, cm3 as m³ and thousandths as a percentage', () => {
    expect(formatPowerW(120_000)).toBe('120 kW')
    expect(formatPowerW(153_600)).toBe('153.6 kW')
    expect(formatPowerW(188_606)).toBe('188.6 kW')
    expect(formatHeatMhps(3_600)).toBe('3.6 hps')
    expect(formatHeatMhps(4_248)).toBe('4.25 hps')
    expect(formatVolumeCm3(60_000_000)).toBe('60 m³')
    expect(formatVolumeCm3(64_200_000)).toBe('64.2 m³')
    expect(formatPermille(1000)).toBe('100%')
    expect(formatPermille(807)).toBe('80.7%')
    expect(formatPermille(250)).toBe('25%')
  })

  it('turns a burn rate in millionths per millisecond into units per hour', () => {
    // A reactor and life support burn 0.05 + 0.03 water per second.
    expect(burnRateUnitsPerHour(80)).toBeCloseTo(288)
  })
})

describe('stationGauges', () => {
  it('drops the decimals of large figures in the short text', () => {
    const status = buildStationStatusRow({
      storage: { used_cm3: 1_234_560_000, capacity_cm3: 2_000_000_000, over_capacity: false },
    })
    expect(stationGauges(status)[2]?.shortText).toBe('1,235 / 2,000 m³')
  })

  it('fills each gauge to the share of its limit in use, all within limits at full speed', () => {
    expect(stationGauges(buildStationStatusRow())).toEqual([
      {
        id: 'power',
        name: 'Power',
        text: '35 kW of 120 kW',
        shortText: '35 / 120 kW',
        fill: 35 / 120,
        tone: 'ok',
      },
      {
        id: 'heat',
        name: 'Heat',
        text: '2.7 hps of 3.6 hps',
        shortText: '2.7 / 3.6 hps',
        fill: 0.75,
        tone: 'ok',
      },
      {
        id: 'storage',
        name: 'Storage',
        text: '15 m³ of 60 m³',
        shortText: '15 / 60 m³',
        fill: 0.25,
        tone: 'ok',
      },
    ])
  })

  it('warns on the balance that slows the factories', () => {
    const [power, heat] = stationGauges(
      buildStationStatusRow({
        power: { generation_w: 120_000, demand_w: 188_606, factor_permille: 636 },
        heat: { production_mhps: 18_099, dissipation_mhps: 15_968, factor_permille: 882 },
      }),
    )
    expect(power).toMatchObject({ fill: 1, tone: 'warning' })
    expect(heat).toMatchObject({ fill: 1, tone: 'warning' })
  })

  it('fills a gauge without a limit, and alerts on storage over capacity', () => {
    const [power, heat, storage] = stationGauges(
      buildStationStatusRow({
        power: { generation_w: 0, demand_w: 9_000, factor_permille: 0 },
        heat: { production_mhps: 0, dissipation_mhps: 0, factor_permille: 1000 },
        storage: { used_cm3: 40_000, capacity_cm3: 0, over_capacity: true },
      }),
    )
    expect(power).toMatchObject({ text: '9 kW of 0 kW', fill: 1, tone: 'warning' })
    expect(heat).toMatchObject({ fill: 0, tone: 'ok' })
    expect(storage).toMatchObject({ text: '0 m³ of 0 m³', fill: 1, tone: 'alert' })
  })
})

describe('factorySpeedText', () => {
  it.each([
    [1000, null, 'Factories at full speed'],
    [807, 'too_hot', 'Factories at 80.7% speed: too hot'],
    [636, 'low_power', 'Factories at 63.6% speed: low power'],
    [250, 'no_water', 'Factories at 25% speed: life support has no water'],
  ] as const)('reads %i with %s as "%s"', (efficiencyPermille, slowdownReason, text) => {
    expect(factorySpeedText({ efficiencyPermille, slowdownReason })).toBe(text)
  })
})

describe('levelEffectLine', () => {
  it.each([
    ['power_generation_w', 120_000, 153_600, 'Power generation (with water)', '120 kW', '153.6 kW'],
    ['heat_dissipation_mhps', 3_600, 4_248, 'Heat dissipation', '3.6 hps', '4.25 hps'],
    ['storage_capacity_cm3', 0, 60_000_000, 'Storage capacity', '0 m³', '60 m³'],
    ['factory_level_gate', 2, 3, 'Highest factory level', '2', '3'],
    ['rig_cargo_units', 150, 225, 'Cargo per rig', '150 units', '225 units'],
  ] as const)('formats %s', (kind, current, next, label, currentText, nextText) => {
    expect(levelEffectLine({ kind, current, next })).toEqual({
      kind,
      label,
      current: currentText,
      next: nextText,
    })
  })
})
