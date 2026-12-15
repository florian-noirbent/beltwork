import { isDomainError, type FactoryJob } from '@beltwork/domain'
import { describe, expect, it } from 'vitest'
import { factoryJobFromRow, factoryJobsEqual, factoryJobToColumns } from './factory-job-rows.js'

const STARTED_AT = Date.parse('2026-03-11T18:00:00.000Z')

const running: FactoryJob = {
  status: 'running',
  blueprintId: 'refine_metal_plates',
  targetCycles: 3,
  cyclesCompleted: 1,
  outputRemainders: new Map([
    ['metal_plates', 240],
    ['conductors', 7],
  ]),
  cycle: { startedAt: STARTED_AT, durationMs: 47_832, outputPermille: 1040 },
}
const blocked: FactoryJob = {
  status: 'blocked',
  blockedReason: 'missing_inputs',
  blueprintId: 'refine_metal_plates',
  targetCycles: null,
  cyclesCompleted: 4,
  outputRemainders: new Map([['metal_plates', 960]]),
}
const completed: FactoryJob = {
  status: 'completed',
  blueprintId: 'assemble_emergency_coolant_pack',
  targetCycles: 2,
  cyclesCompleted: 2,
  outputRemainders: new Map(),
}

describe('factory job rows', () => {
  it('writes the cycle columns of a running job only, and its remainders in key order', () => {
    const columns = factoryJobToColumns('b-1', running)

    expect(columns).toEqual({
      blueprintKey: 'refine_metal_plates',
      status: 'running',
      blockedReason: null,
      cycleStartedAt: new Date(STARTED_AT),
      cycleDurationMs: 47_832,
      cycleOutputPermille: 1040,
      cyclesCompleted: 1,
      targetCycles: 3,
      outputRemainder: { conductors: 7, metal_plates: 240 },
    })
    expect(Object.keys(columns.outputRemainder)).toEqual(['conductors', 'metal_plates'])
    expect(factoryJobToColumns('b-1', blocked)).toMatchObject({
      status: 'blocked',
      blockedReason: 'missing_inputs',
      cycleStartedAt: null,
      cycleDurationMs: null,
      cycleOutputPermille: null,
    })
  })

  it.each([
    ['running', running],
    ['blocked', blocked],
    ['completed', completed],
  ])('reads back a %s job from its columns', (_status, job) => {
    expect(factoryJobFromRow('b-1', factoryJobToColumns('b-1', job))).toEqual(job)
  })

  it('refuses to write a pending job', () => {
    const pending: FactoryJob = { ...completed, status: 'pending' }

    let error: unknown
    try {
      factoryJobToColumns('b-1', pending)
    } catch (thrown) {
      error = thrown
    }

    expect(isDomainError(error) && error.code).toBe('invalid_station_state')
  })

  it.each([
    [
      'a running row without a cycle',
      { ...factoryJobToColumns('b-1', running), cycleDurationMs: null },
    ],
    [
      'a blocked row without a reason',
      { ...factoryJobToColumns('b-1', blocked), blockedReason: null },
    ],
  ])('refuses to read %s', (_name, row) => {
    expect(() => factoryJobFromRow('b-1', row)).toThrow(/stored factory job of building b-1/)
  })

  it('compares every stored field, and remainders whatever their order', () => {
    const reordered: FactoryJob = {
      ...running,
      outputRemainders: new Map([
        ['conductors', 7],
        ['metal_plates', 240],
      ]),
    }

    expect(factoryJobsEqual(running, reordered)).toBe(true)
    expect(factoryJobsEqual(blocked, { ...blocked })).toBe(true)
    expect(factoryJobsEqual(completed, { ...completed })).toBe(true)
    const changes: FactoryJob[] = [
      { ...running, cycle: { ...running.cycle, startedAt: STARTED_AT + 1 } },
      { ...running, cycle: { ...running.cycle, durationMs: 1 } },
      { ...running, cycle: { ...running.cycle, outputPermille: 1000 } },
      { ...running, cyclesCompleted: 2 },
      { ...running, targetCycles: null },
      { ...running, blueprintId: 'refine_polymer_parts' },
      { ...running, outputRemainders: new Map([['metal_plates', 240]]) },
      {
        ...running,
        outputRemainders: new Map([
          ['metal_plates', 240],
          ['conductors', 8],
        ]),
      },
      { ...blocked, cyclesCompleted: 1 },
    ]
    for (const changed of changes) {
      expect(factoryJobsEqual(running, changed)).toBe(false)
    }
    expect(factoryJobsEqual(blocked, { ...blocked, blockedReason: 'storage_full' })).toBe(false)
  })
})
