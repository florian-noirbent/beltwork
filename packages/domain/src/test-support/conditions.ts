import type {
  FactoryBlockedCondition,
  StationCondition,
  StationConditionRecord,
} from '../station/conditions.js'
import type { FactoryBlockedReason } from '../station/factory.js'

/**
 * A condition record of a test station (roadmap item `P4-07`): a condition that began at
 * `openedAt` and holds, unless `clearedAt` is given.
 */
export function conditionRecord(
  condition: StationCondition,
  openedAt: number,
  clearedAt: number | null = null,
  occurrences = 1,
): StationConditionRecord {
  return { condition, openedAt, clearedAt, occurrences }
}

/**
 * The `factory_blocked` condition of the job of a test building, whose id is `b-<buildingType>`
 * as `factoryBuilding` gives it.
 */
export function blockedCondition(
  buildingType: string,
  blueprintId: string,
  reason: FactoryBlockedReason = 'missing_inputs',
): FactoryBlockedCondition {
  return {
    kind: 'factory_blocked',
    buildingId: `b-${buildingType}`,
    buildingType,
    blueprintId,
    reason,
  }
}
