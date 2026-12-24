import type {
  FactoryBlockedCondition,
  StationCondition,
  StationConditionRecord,
} from '../station/conditions.js'
import type { FactoryBlockedReason } from '../station/factory.js'

/** Holds, unless `clearedAt` is given. */
export function conditionRecord(
  condition: StationCondition,
  openedAt: number,
  clearedAt: number | null = null,
  occurrences = 1,
): StationConditionRecord {
  return { condition, openedAt, clearedAt, occurrences }
}

/** The building's id is `b-<buildingType>`, as `factoryBuilding` gives it. */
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
