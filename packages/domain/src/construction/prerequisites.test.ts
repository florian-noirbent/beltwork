import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { expectDomainError } from '../test-support/expect-domain-error.js'
import {
  isPrerequisiteMet,
  parsePrerequisite,
  unmetLevelPrerequisites,
  unmetPrerequisites,
} from './prerequisites.js'

const BUILDING_IDS = ['life_support', 'refinery', 'scanner_survey', 'storage'] as const

describe('parsePrerequisite', () => {
  it('splits a prerequisite into building id and level', () => {
    expect(parsePrerequisite('life_support:1')).toEqual({ buildingId: 'life_support', level: 1 })
    expect(parsePrerequisite('scanner_survey:12')).toEqual({
      buildingId: 'scanner_survey',
      level: 12,
    })
  })

  it('throws invalid_prerequisite for text that does not have the form', () => {
    for (const text of ['life_support', 'life_support:0', ':1', 'Life:1', 'a:1:2', 'a:01', '']) {
      expectDomainError(() => parsePrerequisite(text), 'invalid_prerequisite')
    }
  })
})

describe('isPrerequisiteMet', () => {
  const requirement = { buildingId: 'refinery', level: 2 }

  it('is met at the required level and above', () => {
    expect(isPrerequisiteMet(requirement, new Map([['refinery', 2]]))).toBe(true)
    expect(isPrerequisiteMet(requirement, new Map([['refinery', 5]]))).toBe(true)
  })

  it('is not met below the required level, under construction (level 0) or when absent', () => {
    expect(isPrerequisiteMet(requirement, new Map([['refinery', 1]]))).toBe(false)
    expect(isPrerequisiteMet(requirement, new Map([['refinery', 0]]))).toBe(false)
    expect(isPrerequisiteMet(requirement, new Map())).toBe(false)
  })
})

describe('unmetPrerequisites', () => {
  // The assembler's prerequisites in gameconfig/buildings.json.
  const assemblerRequires = ['refinery:2', 'life_support:2']

  it('lists the unmet prerequisites in config order', () => {
    expect(unmetPrerequisites(assemblerRequires, new Map([['life_support', 1]]))).toEqual([
      { buildingId: 'refinery', level: 2 },
      { buildingId: 'life_support', level: 2 },
    ])
    expect(
      unmetPrerequisites(
        assemblerRequires,
        new Map([
          ['refinery', 2],
          ['life_support', 1],
        ]),
      ),
    ).toEqual([{ buildingId: 'life_support', level: 2 }])
  })

  it('is empty when every prerequisite is met, or when there is none', () => {
    const levels = new Map([
      ['refinery', 3],
      ['life_support', 2],
    ])
    expect(unmetPrerequisites(assemblerRequires, levels)).toEqual([])
    expect(unmetPrerequisites([], new Map())).toEqual([])
  })

  it('throws invalid_prerequisite for a malformed prerequisite', () => {
    expectDomainError(() => unmetPrerequisites(['refinery'], new Map()), 'invalid_prerequisite')
  })

  it('keeps a met prerequisite met after any upgrade', async () => {
    const idArbitrary = fc.constantFrom(...BUILDING_IDS)
    await fc.assert(
      fc.property(
        fc.array(fc.tuple(idArbitrary, fc.integer({ min: 1, max: 10 })), { maxLength: 4 }),
        fc.dictionary(idArbitrary, fc.integer({ min: 0, max: 10 })),
        idArbitrary,
        (requirementPairs, levelRecord, upgradedId) => {
          const required = requirementPairs.map(([id, level]) => `${id}:${String(level)}`)
          const before = new Map(Object.entries(levelRecord))
          const after = new Map(before).set(upgradedId, (before.get(upgradedId) ?? 0) + 1)

          const unmetAfter = unmetPrerequisites(required, after)
          const unmetBefore = unmetPrerequisites(required, before)
          // Every prerequisite still unmet after the upgrade was already unmet before it.
          for (const requirement of unmetAfter) {
            expect(unmetBefore).toContainEqual(requirement)
          }
          expect(unmetAfter.length).toBeLessThanOrEqual(unmetBefore.length)
        },
      ),
    )
  })
})

describe('unmetLevelPrerequisites', () => {
  const docks = {
    unlock_prereqs: { buildings_required: ['scanner:1'] },
    upgrade_prereqs: [
      { from_level: 3, buildings_required: ['scanner:2'] },
      { from_level: 5, buildings_required: ['storage:4', 'scanner:3'] },
    ],
  }

  it('asks below the first upgrade prerequisite only for the unlock ones', () => {
    expect(unmetLevelPrerequisites(docks, 2, new Map([['scanner', 1]]))).toEqual([])
    expect(unmetLevelPrerequisites(docks, 2, new Map())).toEqual([
      { buildingId: 'scanner', level: 1 },
    ])
  })

  it('asks from its level on for an upgrade prerequisite', () => {
    const levels = new Map([['scanner', 1]])
    expect(unmetLevelPrerequisites(docks, 3, levels)).toEqual([{ buildingId: 'scanner', level: 2 }])
    expect(unmetLevelPrerequisites(docks, 4, levels)).toEqual([{ buildingId: 'scanner', level: 2 }])
  })

  it('names a building once, with the highest level it needs', () => {
    expect(unmetLevelPrerequisites(docks, 5, new Map())).toEqual([
      { buildingId: 'scanner', level: 3 },
      { buildingId: 'storage', level: 4 },
    ])
  })
})
