import { describe, expect, it } from 'vitest'
import { buildBuildingRow } from '../../../../test/fixtures/stationRows'
import {
  assessConstructionOrder,
  buildingStatusLabel,
  constructionJobProgress,
  findRunningConstructionJob,
  formatConstructionDuration,
  toCostLines,
} from './constructionOrder'

describe('toCostLines', () => {
  it('puts each cost line next to the owned amount, in cost order', () => {
    expect(
      toCostLines(
        [
          { resourceKey: 'metals', amount: 80 },
          { resourceKey: 'water', amount: 40 },
        ],
        [
          { resourceKey: 'water', amount: 100 },
          { resourceKey: 'metals', amount: 30 },
        ],
      ),
    ).toEqual([
      { resourceKey: 'metals', amount: 80, owned: 30, shortfall: 50 },
      { resourceKey: 'water', amount: 40, owned: 100, shortfall: 0 },
    ])
  })

  it('counts a resource missing from the inventory as none', () => {
    expect(toCostLines([{ resourceKey: 'conductors', amount: 5 }], [])).toEqual([
      { resourceKey: 'conductors', amount: 5, owned: 0, shortfall: 5 },
    ])
  })
})

/** Without VIP, nothing may wait. */
const noQueue = { constructionQueue: { capacity: 0, jobs: [] } }

describe('assessConstructionOrder', () => {
  const level = {
    cost: [{ resourceKey: 'metals', amount: 80 }],
    durationSec: 180,
    unmetPrerequisites: [],
  }

  it('allows an affordable level with met prerequisites and a free queue', () => {
    const assessment = assessConstructionOrder(level, [{ resourceKey: 'metals', amount: 80 }], {
      buildings: [buildBuildingRow()],
      ...noQueue,
    })

    expect(assessment.blockers).toEqual([])
    expect(assessment.canOrder).toBe(true)
  })

  it('lists every blocker in the order the API checks them', () => {
    const upgrading = buildBuildingRow({
      status: 'upgrading',
      upgrade_started_at: '2026-03-12T17:00:00.000Z',
      upgrade_finish_at: '2026-03-12T17:05:00.000Z',
    })
    const prerequisite = { buildingType: 'life_support', level: 1, currentLevel: 0 }
    const assessment = assessConstructionOrder(
      { ...level, unmetPrerequisites: [prerequisite], lifeSupportGateLevel: 2 },
      [],
      { buildings: [upgrading], ...noQueue },
    )

    expect(assessment.blockers).toEqual([
      { kind: 'prerequisites_not_met', prerequisites: [prerequisite] },
      { kind: 'life_support_gate', allowedLevel: 2 },
      { kind: 'queue_busy', runningJob: upgrading },
      {
        kind: 'missing_resources',
        lines: [{ resourceKey: 'metals', amount: 80, owned: 0, shortfall: 80 }],
      },
    ])
    expect(assessment.canOrder).toBe(false)
  })

  it('lets an order wait behind the running job while the queue has room', () => {
    const inventory = [{ resourceKey: 'metals', amount: 80 }]
    const buildings = [
      buildBuildingRow({
        status: 'upgrading',
        upgrade_started_at: '2026-03-12T17:00:00.000Z',
        upgrade_finish_at: '2026-03-12T17:05:00.000Z',
      }),
    ]
    const job = {
      id: 'job-1',
      position: 1,
      buildingId: 'building-9',
      buildingType: 'storage',
      slotIndex: 9,
      level: 1,
    }

    expect(
      assessConstructionOrder(level, inventory, {
        buildings,
        constructionQueue: { capacity: 2, jobs: [job] },
      }),
    ).toMatchObject({ blockers: [], canOrder: true, joinsQueue: true })
    expect(
      assessConstructionOrder(level, inventory, {
        buildings,
        constructionQueue: { capacity: 1, jobs: [job] },
      }),
    ).toMatchObject({
      blockers: [{ kind: 'queue_full', capacity: 1 }],
      canOrder: false,
      joinsQueue: false,
    })
  })
})

describe('assessConstructionOrder and the life support gate', () => {
  const level = {
    cost: [],
    durationSec: 180,
    unmetPrerequisites: [],
  }

  it('blocks a next level that the life support gate refuses, even at level 0 allowed', () => {
    for (const allowedLevel of [0, 3]) {
      const assessment = assessConstructionOrder(
        { ...level, lifeSupportGateLevel: allowedLevel },
        [],
        { buildings: [], ...noQueue },
      )
      expect(assessment.blockers).toEqual([{ kind: 'life_support_gate', allowedLevel }])
      expect(assessment.canOrder).toBe(false)
    }
  })

  it('allows a level without a gate, and a buildable entry, which has none', () => {
    expect(
      assessConstructionOrder({ ...level, lifeSupportGateLevel: null }, [], {
        buildings: [],
        ...noQueue,
      }).canOrder,
    ).toBe(true)
    expect(assessConstructionOrder(level, [], { buildings: [], ...noQueue }).canOrder).toBe(true)
  })
})

describe('findRunningConstructionJob', () => {
  it('finds a constructing or upgrading building and ignores idle ones', () => {
    const idle = buildBuildingRow()
    const constructing = buildBuildingRow({
      level: 0,
      status: 'constructing',
      upgrade_started_at: '2026-03-12T17:00:00.000Z',
      upgrade_finish_at: '2026-03-12T17:05:00.000Z',
    })

    expect(findRunningConstructionJob([idle])).toBeUndefined()
    expect(findRunningConstructionJob([idle, constructing])).toBe(constructing)
  })
})

describe('constructionJobProgress', () => {
  const running = {
    status: 'upgrading' as const,
    upgradeStartedAt: '2026-03-12T17:00:00.000Z',
    upgradeFinishAt: '2026-03-12T17:04:00.000Z',
  }

  it('gives the fraction done and the time left', () => {
    expect(constructionJobProgress(running, Date.parse('2026-03-12T17:03:00.000Z'))).toEqual({
      progress: 0.75,
      remainingMs: 60_000,
    })
  })

  it('stays at done with no time left once the finish is past', () => {
    expect(constructionJobProgress(running, Date.parse('2026-03-12T17:10:00.000Z'))).toEqual({
      progress: 1,
      remainingMs: 0,
    })
  })

  it('gives nothing for an idle building or unusable instants', () => {
    expect(
      constructionJobProgress(
        { status: 'idle', upgradeStartedAt: null, upgradeFinishAt: null },
        Date.now(),
      ),
    ).toBeNull()
    expect(
      constructionJobProgress(
        { ...running, upgradeFinishAt: running.upgradeStartedAt },
        Date.now(),
      ),
    ).toBeNull()
  })
})

describe('formatConstructionDuration', () => {
  it.each([
    [0, '0s'],
    [45, '45s'],
    [44.2, '45s'],
    [185, '3m 05s'],
    [3_720, '1h 02m'],
    [187_200, '2d 04h'],
  ])('formats %s seconds as %s', (seconds, text) => {
    expect(formatConstructionDuration(seconds)).toBe(text)
  })
})

describe('buildingStatusLabel', () => {
  it('labels every status', () => {
    expect(buildingStatusLabel('constructing')).toBe('Under construction')
    expect(buildingStatusLabel('idle')).toBe('Idle')
    expect(buildingStatusLabel('upgrading')).toBe('Upgrading')
  })
})
