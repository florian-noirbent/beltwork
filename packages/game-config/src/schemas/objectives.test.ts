import { describe, expect, it } from 'vitest'
import { formatIssuePath } from '../issues.js'
import { readRealRawConfig, setAt } from '../test-support/fixtures.js'
import { CONTRACT_TERMS, objectivesConfigSchema, type ObjectiveGoal } from './objectives.js'

/** A fresh copy, as parsed JSON. */
function realObjectives(): object {
  return readRealRawConfig().objectives as object
}

/** Each issue as `path: message`. */
function issuesWith(path: readonly PropertyKey[], value: unknown): string[] {
  const file = realObjectives()
  setAt(file, path, value)
  const result = objectivesConfigSchema.safeParse(file)
  return result.success
    ? []
    : result.error.issues.map((issue) => `${formatIssuePath(issue.path)}: ${issue.message}`)
}

const CONTRACT_TEXT_ISSUE =
  'must not refer to a contract, a delivery or the cycler: contracts are late game (decision D30)'

describe('objectivesConfigSchema on the real file', () => {
  const { objectives, contract_steps: contractSteps } =
    objectivesConfigSchema.parse(realObjectives())

  it('guides the first session to station upgrades, radiators before the refinery (P8-01)', () => {
    expect(objectives.map((objective) => [objective.id, objective.goal])).toEqual<
      [string, ObjectiveGoal][]
    >([
      ['send_rig', { kind: 'rig_reaches_asteroid' }],
      ['build_life_support', { kind: 'building_built', building_id: 'life_support' }],
      ['build_radiators', { kind: 'building_built', building_id: 'radiators' }],
      ['build_refinery', { kind: 'building_built', building_id: 'refinery' }],
      ['refine_plates', { kind: 'blueprint_produced', blueprint_id: 'refine_metal_plates' }],
      ['first_upgrade', { kind: 'building_upgraded', level: 2 }],
      ['build_trade_dock', { kind: 'building_built', building_id: 'trade_dock' }],
      ['first_sale', { kind: 'hub_sale' }],
      ['upgrade_further', { kind: 'building_upgraded', level: 3 }],
    ])
  })

  it('then leads to the contracts, life support before the factories it bounds', () => {
    expect(contractSteps.map(({ goal }) => goal)).toEqual<ObjectiveGoal[]>([
      { kind: 'building_upgraded', building_id: 'life_support', level: 2 },
      { kind: 'building_upgraded', building_id: 'refinery', level: 2 },
      { kind: 'building_built', building_id: 'assembler' },
      { kind: 'building_upgraded', building_id: 'assembler', level: 2 },
      { kind: 'blueprint_produced', blueprint_id: 'refine_coolant_cells' },
      { kind: 'blueprint_produced', blueprint_id: 'assemble_station_parts' },
      { kind: 'blueprint_produced', blueprint_id: 'assemble_rig_kits' },
      { kind: 'building_upgraded', building_id: 'scanner_survey', level: 2 },
      { kind: 'building_upgraded', building_id: 'mining_docks', level: 3 },
      { kind: 'building_built', building_id: 'station_thrusters' },
      { kind: 'building_upgraded', building_id: 'storage', level: 3 },
      { kind: 'building_upgraded', building_id: 'trade_dock', level: 4 },
      { kind: 'building_upgraded', building_id: 'trade_dock', level: 5 },
    ])
  })

  it('has no objective that refers to a contract or a delivery (decision D30)', () => {
    for (const objective of objectives) {
      expect(JSON.stringify(objective)).not.toMatch(CONTRACT_TERMS)
      expect(objective.goal.kind).not.toMatch(/contract|deliver|cycler/)
    }
  })
})

describe('CONTRACT_TERMS', () => {
  it.each([
    'Fill a contract',
    'Contracts pay well',
    'Deliver rig kits',
    'Make a delivery',
    'Two deliveries',
    'Meet the Aldrin Cycler',
  ])('matches "%s"', (text) => {
    expect(text).toMatch(CONTRACT_TERMS)
  })

  it.each(['Build a Trade Dock', 'Sell goods at a hub', 'Contraction', 'Delivered goods'])(
    'matches only whole words: "%s"',
    (text) => {
      expect(CONTRACT_TERMS.test(text)).toBe(text === 'Delivered goods')
    },
  )
})

describe('objectivesConfigSchema', () => {
  it('rejects a title or a hint that refers to a contract', () => {
    expect(issuesWith(['objectives', 0, 'title'], 'Fill a contract')).toEqual([
      `objectives[0].title: ${CONTRACT_TEXT_ISSUE}`,
    ])
    expect(issuesWith(['objectives', 7, 'hint'], 'Send a delivery to the Aldrin Cycler.')).toEqual([
      `objectives[7].hint: ${CONTRACT_TEXT_ISSUE}`,
    ])
  })

  it('has no goal kind for a contract or a delivery', () => {
    expect(issuesWith(['objectives', 0, 'goal'], { kind: 'contract_delivered' })).toHaveLength(1)
  })

  it('rejects an upgrade to level 1, which is a construction', () => {
    expect(issuesWith(['objectives', 5, 'goal', 'level'], 1)).toEqual([
      'objectives[5].goal.level: must be at least 2: level 1 is a construction',
    ])
  })

  it('rejects a goal with a key its kind does not name', () => {
    expect(
      issuesWith(['objectives', 7, 'goal'], { kind: 'hub_sale', hub_id: 'ares_depot' }),
    ).toEqual(['objectives[7].goal: Unrecognized key: "hub_id"'])
  })

  it('rejects a duplicate objective id', () => {
    expect(issuesWith(['objectives', 2, 'id'], 'send_rig')).toEqual([
      'objectives[2].id: duplicate objective id "send_rig" (first defined at index 0)',
    ])
  })

  it('rejects a duplicate contract step id, and lets a step name the contracts', () => {
    expect(issuesWith(['contract_steps', 1, 'id'], 'upgrade_life_support')).toEqual([
      'contract_steps[1].id: duplicate objective id "upgrade_life_support" (first defined at index 0)',
    ])
    expect(issuesWith(['contract_steps', 0, 'title'], 'Fill a contract')).toEqual([])
  })

  it('rejects an empty list', () => {
    expect(issuesWith(['contract_steps'], [])).toEqual([
      'contract_steps: must list at least one step',
    ])
    expect(issuesWith(['objectives'], [])).toEqual(['objectives: must list at least one objective'])
  })
})
