import { describe, expect, it } from 'vitest'
import type { CatalogBlueprintEntry } from '../../../../features/catalog/catalog'
import type { FactoryJobRow } from '../../../../types/app'
import {
  blueprintOptions,
  cycleDurationSeconds,
  cycleProgress,
  cycleSecondsLeft,
  defaultBlueprintId,
  factorySpeedIssues,
  formatDuration,
  parseBatchCount,
  toProductionOrder,
} from './factoryPanelModel'

const START_MS = Date.parse('2026-03-12T17:00:00.000Z')

function blueprint(overrides: Partial<CatalogBlueprintEntry> = {}): CatalogBlueprintEntry {
  return {
    id: 'plates',
    name: 'Plates',
    iconPath: '/icons/blueprints/plates.png',
    description: 'Presses metals into plates.',
    buildingId: 'refinery',
    minBuildingLevel: 1,
    baseDurationSec: 30,
    inputs: [
      { resourceId: 'metals', amount: 4 },
      { resourceId: 'water', amount: 1 },
    ],
    outputs: [{ resourceId: 'metal_plates', amount: 1 }],
    ...overrides,
  }
}

function job(overrides: Partial<FactoryJobRow> = {}): FactoryJobRow {
  return {
    blueprintId: 'plates',
    status: 'running',
    blockedReason: null,
    targetCycles: null,
    cyclesCompleted: 0,
    cycleStartedAt: new Date(START_MS).toISOString(),
    cycleFinishAt: new Date(START_MS + 90_500).toISOString(),
    slowdownReason: null,
    ...overrides,
  }
}

const blocked = { status: 'blocked', cycleStartedAt: null, cycleFinishAt: null } as const

describe('blueprintOptions', () => {
  const all = [
    blueprint({ id: 'a' }),
    blueprint({ id: 'b', buildingId: 'assembler' }),
    blueprint({ id: 'c', minBuildingLevel: 3 }),
  ]

  it('keeps the blueprints of the building type, in catalog order, locked below their level', () => {
    expect(blueprintOptions(all, 'refinery', 2).map((o) => [o.blueprint.id, o.isLocked])).toEqual([
      ['a', false],
      ['c', true],
    ])
    expect(blueprintOptions(all, 'refinery', 3).every((o) => !o.isLocked)).toBe(true)
  })

  it('locks every blueprint at level 0', () => {
    expect(blueprintOptions(all, 'refinery', 0).every((o) => o.isLocked)).toBe(true)
  })
})

describe('defaultBlueprintId', () => {
  const options = blueprintOptions(
    [
      blueprint({ id: 'locked', minBuildingLevel: 5 }),
      blueprint({ id: 'a' }),
      blueprint({ id: 'b' }),
    ],
    'refinery',
    1,
  )

  it("selects the job's blueprint when the building lists it", () => {
    expect(defaultBlueprintId(options, job({ blueprintId: 'b' }))).toBe('b')
  })

  it('otherwise selects the first unlocked blueprint', () => {
    expect(defaultBlueprintId(options, null)).toBe('a')
    expect(defaultBlueprintId(options, job({ blueprintId: 'gone' }))).toBe('a')
    expect(defaultBlueprintId(options.slice(0, 1), null)).toBeNull()
  })
})

describe('cycle timing', () => {
  it('measures the running cycle between its start and its finish', () => {
    const running = job()
    expect(cycleProgress(running, START_MS - 1_000)).toBe(0)
    expect(cycleProgress(running, START_MS + 45_250)).toBe(0.5)
    expect(cycleProgress(running, START_MS + 200_000)).toBe(1)
    expect(cycleDurationSeconds(running)).toBe(91)
    expect(cycleSecondsLeft(running, START_MS + 90_000)).toBe(1)
    expect(cycleSecondsLeft(running, START_MS + 100_000)).toBe(0)
  })

  it('has no cycle while blocked or completed', () => {
    for (const idle of [job(blocked), job({ ...blocked, status: 'completed' })]) {
      expect(cycleProgress(idle, START_MS)).toBe(0)
      expect(cycleSecondsLeft(idle, START_MS)).toBeNull()
      expect(cycleDurationSeconds(idle)).toBeNull()
    }
  })
})

describe('factorySpeedIssues', () => {
  it('lists the inputs of one cycle the inventory lacks for a job missing inputs', () => {
    expect(
      factorySpeedIssues(job({ ...blocked, blockedReason: 'missing_inputs' }), blueprint(), [
        { resourceKey: 'metals', amount: 3 },
        { resourceKey: 'water', amount: 1 },
      ]),
    ).toEqual([
      {
        kind: 'blocked',
        reason: 'missing_inputs',
        shortages: [{ resourceId: 'metals', needed: 4, held: 3 }],
      },
    ])
  })

  it('lists no shortage when the catalog does not know the blueprint', () => {
    expect(
      factorySpeedIssues(job({ ...blocked, blockedReason: 'missing_inputs' }), undefined, []),
    ).toEqual([{ kind: 'blocked', reason: 'missing_inputs', shortages: [] }])
  })

  it('puts the blocked reason before the slowdown reason', () => {
    expect(
      factorySpeedIssues(
        job({ ...blocked, blockedReason: 'storage_full', slowdownReason: 'low_power' }),
        blueprint(),
        [],
      ),
    ).toEqual([
      { kind: 'blocked', reason: 'storage_full' },
      { kind: 'slowed', reason: 'low_power' },
    ])
  })

  it('finds nothing for a job at full speed', () => {
    expect(factorySpeedIssues(job(), blueprint(), [])).toEqual([])
  })
})

describe('production order', () => {
  it('accepts a whole batch count from 1 to the catalog bound', () => {
    expect(parseBatchCount(' 1 ', 50)).toBe(1)
    expect(parseBatchCount('50', 50)).toBe(50)
    for (const invalid of ['0', '51', '2.5', '-3', '1e2', '']) {
      expect(parseBatchCount(invalid, 50)).toBeNull()
    }
  })

  it('builds the order only when it is complete', () => {
    expect(toProductionOrder('a', 'continuous', 'ignored', 50)).toEqual({
      blueprintId: 'a',
      mode: 'continuous',
    })
    expect(toProductionOrder('a', 'batch', '12', 50)).toEqual({
      blueprintId: 'a',
      mode: 'batch',
      batchCount: 12,
    })
    expect(toProductionOrder('a', 'batch', '99', 50)).toBeNull()
    expect(toProductionOrder(null, 'continuous', '1', 50)).toBeNull()
  })
})

describe('formatDuration', () => {
  it('writes seconds, minutes and hours', () => {
    expect(formatDuration(45)).toBe('45 s')
    expect(formatDuration(60)).toBe('1 min')
    expect(formatDuration(90)).toBe('1 min 30 s')
    expect(formatDuration(3600)).toBe('1 h')
    expect(formatDuration(7500)).toBe('2 h 5 min')
    expect(formatDuration(-4)).toBe('0 s')
  })
})
