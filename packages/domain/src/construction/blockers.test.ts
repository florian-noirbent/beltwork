import { describe, expect, it } from 'vitest'
import { expectDomainError } from '../test-support/expect-domain-error.js'
import { constructionBlockers, type ConstructionGate } from './blockers.js'

// The refinery's cap and prerequisites in gameconfig/buildings.json.
const refinery: ConstructionGate = {
  max_level: 10,
  unlock_prereqs: { buildings_required: ['life_support:1'] },
}

const idleSite = { levels: new Map([['life_support', 1]]), statuses: ['idle' as const] }

describe('constructionBlockers', () => {
  it('is empty when the level may start', () => {
    expect(constructionBlockers(refinery, 1, idleSite)).toEqual([])
    expect(constructionBlockers(refinery, 10, idleSite)).toEqual([])
  })

  it('reports a level above max_level', () => {
    expect(constructionBlockers(refinery, 11, idleSite)).toEqual([
      { code: 'max_level_reached', maxLevel: 10 },
    ])
  })

  it('reports each unmet prerequisite with the level the station has', () => {
    const site = { levels: new Map([['life_support', 0]]), statuses: [] }
    expect(constructionBlockers(refinery, 1, site)).toEqual([
      {
        code: 'prerequisite_not_met',
        requirement: { buildingId: 'life_support', level: 1 },
        currentLevel: 0,
      },
    ])
  })

  it('reports an upgrade prerequisite only from its level on', () => {
    const gated: ConstructionGate = {
      ...refinery,
      upgrade_prereqs: [{ from_level: 4, buildings_required: ['storage:3'] }],
    }
    expect(constructionBlockers(gated, 3, idleSite)).toEqual([])
    expect(constructionBlockers(gated, 4, idleSite)).toEqual([
      {
        code: 'prerequisite_not_met',
        requirement: { buildingId: 'storage', level: 3 },
        currentLevel: 0,
      },
    ])
  })

  it('reports a full queue (D4)', () => {
    const site = { levels: new Map([['life_support', 1]]), statuses: ['upgrading' as const] }
    expect(constructionBlockers(refinery, 1, site)).toEqual([
      { code: 'construction_queue_full', slots: 1 },
    ])
  })

  it('reports a factory level above the life support gate, and nothing at the gate', () => {
    const gated = { ...idleSite, factoryLevelGate: 3 }
    expect(constructionBlockers(refinery, 3, gated)).toEqual([])
    expect(constructionBlockers(refinery, 4, gated)).toEqual([
      { code: 'life_support_level_too_low', allowedLevel: 3 },
    ])
  })

  it('lists every blocker in the order cap, prerequisites, life support gate, queue', () => {
    const assembler: ConstructionGate = {
      max_level: 10,
      unlock_prereqs: { buildings_required: ['refinery:2', 'life_support:2'] },
    }
    const site = {
      levels: new Map([
        ['refinery', 1],
        ['life_support', 1],
      ]),
      statuses: ['constructing' as const],
      factoryLevelGate: 1,
    }
    expect(constructionBlockers(assembler, 11, site).map((blocker) => blocker.code)).toEqual([
      'max_level_reached',
      'prerequisite_not_met',
      'prerequisite_not_met',
      'life_support_level_too_low',
      'construction_queue_full',
    ])
  })

  it('has no station level: only max_level, prerequisites and the factory gate cap a level (D5)', () => {
    const noPrerequisites: ConstructionGate = {
      max_level: 12,
      unlock_prereqs: { buildings_required: [] },
    }
    for (let level = 1; level <= 12; level += 1) {
      expect(
        constructionBlockers(noPrerequisites, level, { levels: new Map(), statuses: [] }),
      ).toEqual([])
    }
  })

  it('throws invalid_level for a level that is not a whole number of at least 1', () => {
    expectDomainError(() => constructionBlockers(refinery, 0, idleSite), 'invalid_level')
  })
})
