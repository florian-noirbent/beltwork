import type { Objective } from '@beltwork/contracts'
import { describe, expect, it } from 'vitest'
import type { BuildingRow } from '../../types/app'
import { guideTargets, isGoalUnderWay } from './guideTargets'

const goal = (overrides: Partial<Objective>): Objective => ({
  id: 'goal',
  title: 'Goal',
  hint: 'Do it.',
  goal_kind: 'building_upgraded',
  building_id: null,
  blueprint_id: null,
  completed_at: null,
  ...overrides,
})
const building = (type: string, status: BuildingRow['status']) => ({ type, status }) as BuildingRow

describe('guideTargets', () => {
  it('leads to the goods that the player holds most of', () => {
    const inventory = [
      { resourceKey: 'water', amount: 5 },
      { resourceKey: 'metals', amount: 80 },
      { resourceKey: 'silicates', amount: 0 },
    ]
    expect(guideTargets(goal({ goal_kind: 'hub_sale' }), inventory)).toEqual([
      'send-trip',
      'sell:metals',
      'sell:water',
      'hub',
      'nav:/market',
      'menu',
    ])
  })

  it('leads nowhere for a kind of goal that this version does not know', () => {
    expect(guideTargets(goal({ goal_kind: 'new_kind' }), [])).toEqual([])
  })
})

describe('isGoalUnderWay', () => {
  it('is true while the building of the goal is built or upgraded', () => {
    const station = {
      buildings: [building('refinery', 'upgrading'), building('storage', 'idle')],
      activeMiningOperations: [],
    }
    expect(isGoalUnderWay(goal({}), station)).toBe(true)
    expect(isGoalUnderWay(goal({ building_id: 'refinery' }), station)).toBe(true)
    expect(isGoalUnderWay(goal({ building_id: 'storage' }), station)).toBe(false)
  })
})
