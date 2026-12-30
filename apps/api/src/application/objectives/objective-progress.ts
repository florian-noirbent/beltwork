import type { ObjectivesResponse } from '@beltwork/contracts'
import type { DeepReadonly, ObjectiveDefinition, ObjectiveGoal } from '@beltwork/game-config'
import type { JournalEntryMatch, ObjectiveJournalReader } from '../ports/objective-journal.js'

const NO_METADATA = {}

export function journalEntryMatchOfGoal(goal: DeepReadonly<ObjectiveGoal>): JournalEntryMatch {
  switch (goal.kind) {
    case 'rig_reaches_asteroid':
      return {
        eventTypes: ['station.mining.rig.arrived.v1'],
        metadataEquals: NO_METADATA,
        metadataAtLeast: NO_METADATA,
      }
    case 'building_built':
      return {
        eventTypes: ['station.building.construction.completed.v1'],
        metadataEquals: { building_type: goal.building_id },
        metadataAtLeast: NO_METADATA,
      }
    case 'building_upgraded':
      return {
        eventTypes: ['station.building.upgrade.finalize.v1'],
        metadataEquals:
          goal.building_id === undefined ? NO_METADATA : { building_type: goal.building_id },
        metadataAtLeast: { level: goal.level },
      }
    case 'blueprint_produced':
      return {
        // A batch of one cycle writes only the second.
        eventTypes: [
          'station.factory.first_cycle.finished.v1',
          'station.factory.batch.finished.v1',
        ],
        metadataEquals: { blueprint_id: goal.blueprint_id },
        metadataAtLeast: NO_METADATA,
      }
    case 'hub_sale':
      return {
        eventTypes: ['station.trade.trip.arrived.v1'],
        metadataEquals: NO_METADATA,
        metadataAtLeast: { released_credits: 1 },
      }
  }
}

interface ObjectiveProgressDeps {
  readonly journal: ObjectiveJournalReader
  readonly objectives: DeepReadonly<ObjectiveDefinition[]>
  readonly contractSteps: DeepReadonly<ObjectiveDefinition[]>
}

/**
 * The instant of an objective is that of the earliest journal entry that completes it, which the
 * cleanup of old entries keeps (`deleteOldJournalEntries`).
 */
export async function readObjectiveProgress(
  deps: ObjectiveProgressDeps,
  playerId: string,
): Promise<ObjectivesResponse> {
  const completedAt = await deps.journal.firstMatchedAt(
    playerId,
    [...deps.objectives, ...deps.contractSteps].map(({ goal }) => journalEntryMatchOfGoal(goal)),
  )
  const withProgress = (
    list: DeepReadonly<ObjectiveDefinition[]>,
    firstIndex: number,
  ): ObjectivesResponse['objectives'] =>
    list.map((objective, index) => {
      const at = completedAt[firstIndex + index] ?? null
      return {
        id: objective.id,
        title: objective.title,
        hint: objective.hint,
        goal_kind: objective.goal.kind,
        building_id: 'building_id' in objective.goal ? (objective.goal.building_id ?? null) : null,
        blueprint_id:
          objective.goal.kind === 'blueprint_produced' ? objective.goal.blueprint_id : null,
        completed_at: at === null ? null : new Date(at).toISOString(),
      }
    })
  return {
    objectives: withProgress(deps.objectives, 0),
    contract_steps: withProgress(deps.contractSteps, deps.objectives.length),
  }
}
