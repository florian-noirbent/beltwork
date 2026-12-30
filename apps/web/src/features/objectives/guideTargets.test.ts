import type { Objective } from '@beltwork/contracts'
import { describe, expect, it } from 'vitest'
import type { BuildingRow } from '../../types/app'
import type { MarketTrip } from '../market/marketModels'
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
    expect(guideTargets(goal({ goal_kind: 'hub_sale' }), { inventory, factoryType: null })).toEqual(
      ['send-trip', 'sell:metals', 'sell:water', 'hub', 'nav:/market', 'menu'],
    )
  })

  it('leads nowhere for a kind of goal that this version does not know', () => {
    expect(
      guideTargets(goal({ goal_kind: 'new_kind' }), { inventory: [], factoryType: null }),
    ).toEqual([])
  })
})

describe('isGoalUnderWay', () => {
  it('is true while the building of the goal is built or upgraded', () => {
    const station = {
      buildings: [building('refinery', 'upgrading'), building('storage', 'idle')],
      activeMiningOperations: [],
      trips: [],
    }
    expect(isGoalUnderWay(goal({}), station)).toBe(true)
    expect(isGoalUnderWay(goal({ building_id: 'refinery' }), station)).toBe(true)
    expect(isGoalUnderWay(goal({ building_id: 'storage' }), station)).toBe(false)
  })

  it('is true while a rig is out, the blueprint runs or a sale is on its way', () => {
    const idle = { buildings: [], activeMiningOperations: [], trips: [] }
    const rig = goal({ goal_kind: 'rig_reaches_asteroid' })
    expect(isGoalUnderWay(rig, idle)).toBe(false)
    expect(isGoalUnderWay(rig, { ...idle, activeMiningOperations: [{}] })).toBe(true)

    const plates = goal({ goal_kind: 'blueprint_produced', blueprint_id: 'plates' })
    const refinery = { ...building('refinery', 'idle'), factoryJob: { blueprintId: 'plates' } }
    expect(isGoalUnderWay(plates, idle)).toBe(false)
    expect(isGoalUnderWay(plates, { ...idle, buildings: [refinery as BuildingRow] })).toBe(true)

    const sale = goal({ goal_kind: 'hub_sale' })
    const trip = (phase: MarketTrip['phase'], side: 'sale' | 'purchase') => ({
      ...idle,
      trips: [{ phase, lines: [{ side } as MarketTrip['lines'][number]] }],
    })
    expect(isGoalUnderWay(sale, trip('outbound', 'sale'))).toBe(true)
    expect(isGoalUnderWay(sale, trip('outbound', 'purchase'))).toBe(false)
    expect(isGoalUnderWay(sale, trip('completed', 'sale'))).toBe(false)
  })
})
