import { describe, expect, it } from 'vitest'
import type { ActiveMiningOperationRow, MapAsteroid } from '../../types/app'
import {
  formatArrival,
  operationHomeAtMs,
  phaseEndLabel,
  previewTripToAsteroid,
} from './miningTrip'

const operation: ActiveMiningOperationRow = {
  id: 'op-1',
  asteroidId: 'ast-1',
  status: 'flying_to_destination',
  startedAt: '2026-03-11T12:00:00.000Z',
  phaseStartedAt: '2026-03-11T12:00:00.000Z',
  phaseFinishAt: '2026-03-11T12:05:00.000Z',
  returnOriginProgress: null,
  quantity: 0,
  quantityTarget: 120,
  cargoCapacity: 600,
  estimatedAsteroidRemainingUnits: 1000,
  asteroidRemainingUnitsAtLaunch: 880,
  miningRateUnitsPerMin: 60,
  travelMs: 300_000,
}

const asteroid: MapAsteroid = {
  id: 'ast-1',
  // 1 500 map units from the station: 5 minutes each way at 300 per minute.
  x: 900,
  y: 1200,
  isScanned: true,
  drift: { x: 0, y: 0 },
  inScanRange: true,
  yieldMultiplier: 1,
  composition: { iron_ore: 0.7, nickel_ore: 0.2, water_ice: 0.1 },
  scannedRemainingUnits: 5000,
}

describe('operationHomeAtMs', () => {
  it('adds the mining of the haul and the flight home to the end of the outbound flight', () => {
    // 120 units at 60 per minute: 2 minutes of mining, then 5 minutes home.
    expect(operationHomeAtMs(operation)).toBe(Date.parse('2026-03-11T12:12:00.000Z'))
  })

  it('adds the flight home to the end of the mining', () => {
    expect(operationHomeAtMs({ ...operation, status: 'mining' })).toBe(
      Date.parse('2026-03-11T12:10:00.000Z'),
    )
  })

  it('is the end of the phase while flying home', () => {
    expect(operationHomeAtMs({ ...operation, status: 'returning' })).toBe(
      Date.parse('2026-03-11T12:05:00.000Z'),
    )
  })

  it('is null without a phase finish or with an unreadable one', () => {
    expect(operationHomeAtMs({ ...operation, phaseFinishAt: null })).toBeNull()
    expect(operationHomeAtMs({ ...operation, phaseFinishAt: 'soon' })).toBeNull()
  })
})

describe('phaseEndLabel', () => {
  it('names what ends each phase', () => {
    expect(phaseEndLabel('flying_to_destination')).toBe('Reaches the asteroid')
    expect(phaseEndLabel('mining')).toBe('Done mining')
    expect(phaseEndLabel('returning')).toBe('Home')
  })
})

describe('formatArrival', () => {
  const at = Date.parse('2026-03-11T12:04:30.000Z')

  it('says how long from now, then the clock time', () => {
    expect(formatArrival(at, at - 270_000)).toMatch(/^in 4 min 30 s \(.*04.*30.*\)$/)
  })

  it('reads 0 s once the instant has passed', () => {
    expect(formatArrival(at, at + 5_000)).toMatch(/^in 0 s \(/)
  })
})

describe('previewTripToAsteroid', () => {
  const source = {
    miningRig: { cargoUnits: 120, moveSpeedUnitsPerMin: 300 },
    docksMiningRateUnitsPerMin: 60,
    station: { x: 0, y: 0 },
    asteroid,
  }

  it('previews the haul, its resources and each part of the trip', () => {
    expect(previewTripToAsteroid(source)).toEqual({
      kind: 'trip',
      preview: {
        haulUnits: 120,
        cargo: new Map([
          ['iron_ore', 84],
          ['nickel_ore', 24],
          ['water_ice', 12],
        ]),
        travelMs: 300_000,
        miningMs: 120_000,
        roundTripMs: 720_000,
      },
    })
  })

  it('mines faster at the rate the panel shows, the docks rate times the yield multiplier', () => {
    const result = previewTripToAsteroid({
      ...source,
      asteroid: { ...asteroid, yieldMultiplier: 1.5 },
    })

    // 120 units at 90 per minute: 80 seconds.
    expect(result.kind === 'trip' && result.preview.miningMs).toBe(80_000)
  })

  it('reports an asteroid whose last scan found no units left', () => {
    expect(
      previewTripToAsteroid({ ...source, asteroid: { ...asteroid, scannedRemainingUnits: 0 } }),
    ).toEqual({ kind: 'exhausted' })
  })

  it.each([
    ['without built docks', { miningRig: null, docksMiningRateUnitsPerMin: null }],
    ['before the station has loaded', { station: null }],
    ['for an asteroid not scanned', { asteroid: { ...asteroid, isScanned: false } }],
    ['without the scanned units', { asteroid: { ...asteroid, scannedRemainingUnits: undefined } }],
    ['without the composition', { asteroid: { ...asteroid, composition: undefined } }],
    ['without the yield multiplier', { asteroid: { ...asteroid, yieldMultiplier: undefined } }],
  ])('knows nothing %s', (_case, overrides) => {
    expect(previewTripToAsteroid({ ...source, ...overrides })).toEqual({ kind: 'unknown' })
  })
})
