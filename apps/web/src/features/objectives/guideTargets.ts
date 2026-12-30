import type { Objective } from '@beltwork/contracts'
import type { BuildingRow, InventoryRow } from '../../types/app'
import type { MarketTrip } from '../market/marketModels'

/**
 * Names of what the next goal asks the player to press, which the controls carry in `data-guide`.
 * The deepest one that is on the page gets the ring (`useGuideRing`), so the first is the press that
 * reaches the goal, and the last ones lead to its page. `factoryType` makes the blueprint of the goal.
 */
export function guideTargets(
  { goal_kind: kind, building_id: building, blueprint_id: blueprint }: Objective,
  { inventory, factoryType }: { inventory: readonly InventoryRow[]; factoryType: string | null },
): string[] {
  const toStation = ['nav:/station', 'menu']
  switch (kind) {
    case 'rig_reaches_asteroid':
      return ['deploy', 'scan', 'spot', 'nav:/map', 'menu']
    case 'building_built':
      return [`build:${building}`, 'spot', ...toStation]
    case 'building_upgraded':
      return [building === null ? 'upgrade' : `upgrade:${building}`, 'spot', ...toStation]
    case 'blueprint_produced':
      return [
        `produce:${blueprint}`,
        `blueprint:${blueprint}`,
        // Without the factory yet.
        `build:${factoryType}`,
        'spot',
        ...toStation,
      ]
    case 'hub_sale': {
      const largestFirst = [...inventory].sort((a, b) => b.amount - a.amount)
      return [
        'send-trip',
        ...largestFirst.filter(({ amount }) => amount > 0).map((row) => `sell:${row.resourceKey}`),
        'hub',
        'nav:/market',
        'menu',
      ]
    }
    default:
      return []
  }
}

/** Whether the player has started what the goal asks for, and only has to wait. */
export function isGoalUnderWay(
  { goal_kind: kind, building_id: building, blueprint_id: blueprint }: Objective,
  station: {
    buildings: readonly BuildingRow[]
    activeMiningOperations: readonly unknown[]
    trips: readonly Pick<MarketTrip, 'phase' | 'lines'>[]
  },
): boolean {
  switch (kind) {
    case 'rig_reaches_asteroid':
      return station.activeMiningOperations.length > 0
    case 'building_built':
      return station.buildings.some(
        ({ type, status }) => type === building && status === 'constructing',
      )
    case 'building_upgraded':
      return station.buildings.some(
        ({ type, status }) => status === 'upgrading' && (building === null || type === building),
      )
    case 'blueprint_produced':
      return station.buildings.some(({ factoryJob }) => factoryJob?.blueprintId === blueprint)
    case 'hub_sale':
      return station.trips.some(
        ({ phase, lines }) => phase === 'outbound' && lines.some(({ side }) => side === 'sale'),
      )
    default:
      return false
  }
}
