import { describe, expect, it } from 'vitest'
import {
  isInScanArea,
  levelOneScanRangeUnits,
  scannerRulesFromCatalog,
  scanRangeUnits,
  scanRefusal,
  stationScanArea,
  type ScannerRules,
  type ScannerRulesCatalog,
} from './range.js'

const rules: ScannerRules = {
  rangeScaling: new Map([
    ['scanner_survey', { stat: 'scan_range_units', base: 1200, per_level_add: 300 }],
    ['deep_scanner', { stat: 'scan_range_units', base: 2000, per_level_multiplier: 1.5 }],
  ]),
}

describe('scannerRulesFromCatalog', () => {
  it('keeps the range scaling of every building that scales the stat that scan_rules names', () => {
    const catalog = {
      config: {
        asteroids: { scan_rules: { scan_range_stat: 'scan_range_units' } },
        buildings: {
          buildings: [
            { id: 'storage', level_scaling: [{ stat: 'inventory_capacity_m3', base: 1 }] },
            {
              id: 'scanner_survey',
              level_scaling: [{ stat: 'scan_range_units', base: 1200, per_level_add: 300 }],
            },
          ],
        },
      },
    } as unknown as ScannerRulesCatalog
    expect(scannerRulesFromCatalog(catalog).rangeScaling).toEqual(
      new Map([['scanner_survey', { stat: 'scan_range_units', base: 1200, per_level_add: 300 }]]),
    )
  })
})

describe('scanRangeUnits', () => {
  it('is the range stat of the built scanner at its level', () => {
    expect(scanRangeUnits([{ buildingType: 'scanner_survey', level: 1 }], rules)).toBe(1200)
    expect(scanRangeUnits([{ buildingType: 'scanner_survey', level: 3 }], rules)).toBe(1800)
  })

  it('is null without a scanner, and for a scanner under construction', () => {
    expect(scanRangeUnits([], rules)).toBeNull()
    expect(scanRangeUnits([{ buildingType: 'storage', level: 4 }], rules)).toBeNull()
    expect(scanRangeUnits([{ buildingType: 'scanner_survey', level: 0 }], rules)).toBeNull()
  })

  it('takes the largest range of several scanners: ranges do not add up', () => {
    expect(
      scanRangeUnits(
        [
          { buildingType: 'scanner_survey', level: 8 },
          { buildingType: 'deep_scanner', level: 1 },
        ],
        rules,
      ),
    ).toBe(3300)
    expect(
      scanRangeUnits(
        [
          { buildingType: 'scanner_survey', level: 1 },
          { buildingType: 'deep_scanner', level: 2 },
        ],
        rules,
      ),
    ).toBe(3000)
  })
})

describe('levelOneScanRangeUnits', () => {
  it('is the smallest range at level 1 among the scanner types', () => {
    expect(levelOneScanRangeUnits(rules)).toBe(1200)
    expect(
      levelOneScanRangeUnits({
        rangeScaling: new Map([
          ['deep_scanner', { stat: 'scan_range_units', base: 2000, per_level_multiplier: 1.5 }],
        ]),
      }),
    ).toBe(2000)
  })

  it('is null when no building type scans', () => {
    expect(levelOneScanRangeUnits({ rangeScaling: new Map() })).toBeNull()
  })
})

describe('isInScanArea', () => {
  const area = { center: { x: 100, y: 100 }, rangeUnits: 500 }

  it('includes the edge of the disk and excludes what lies beyond it', () => {
    expect(isInScanArea(area, { x: 100, y: 100 })).toBe(true)
    expect(isInScanArea(area, { x: 400, y: 500 })).toBe(true)
    expect(isInScanArea(area, { x: 401, y: 500 })).toBe(false)
  })
})

describe('scanRefusal', () => {
  const station = {
    position: { x: 0, y: 0 },
    buildings: [{ buildingType: 'scanner_survey', level: 1 }],
  }

  it('allows a scan within range', () => {
    expect(scanRefusal(stationScanArea(station, rules), { x: 1200, y: 0 })).toBeNull()
  })

  it('refuses a scan beyond range with out_of_range', () => {
    expect(scanRefusal(stationScanArea(station, rules), { x: 1201, y: 0 })).toEqual({
      code: 'out_of_range',
    })
  })

  it('refuses a station without a built scanner with scanner_required, wherever the asteroid lies', () => {
    const bare = { ...station, buildings: [] }
    expect(stationScanArea(bare, rules)).toBeNull()
    expect(scanRefusal(null, { x: 0, y: 0 })).toEqual({ code: 'scanner_required' })
    expect(scanRefusal(stationScanArea(bare, rules), { x: 5_000, y: 0 })).toEqual({
      code: 'scanner_required',
    })
  })

  it('grows with the scanner level', () => {
    const upgraded = { ...station, buildings: [{ buildingType: 'scanner_survey', level: 2 }] }
    expect(scanRefusal(stationScanArea(upgraded, rules), { x: 1500, y: 0 })).toBeNull()
  })
})
