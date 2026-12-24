import type { ObjectivesResponse } from '@beltwork/contracts'
import type { DeepReadonly, ObjectiveDefinition, ObjectiveGoal } from '@beltwork/game-config'
import type { JournalEntryMatch, ObjectiveJournalReader } from '../ports/objective-journal.js'

const NO_METADATA = {}

/**
 * The journal entries that complete a goal of `gameconfig/objectives.json` (roadmap item `P8-01`).
 * Each goal kind names one journal event type, and the metadata that the station's journal records
 * write for it (`application/station-journal-records.ts` and `factory-journal-records.ts`):
 *
 * - `rig_reaches_asteroid`: `station.mining.rig.arrived.v1`, whatever the asteroid.
 * - `building_built`: `station.building.construction.completed.v1` with that `building_type`.
 * - `building_upgraded`: `station.building.upgrade.finalize.v1` with a `level` of at least the
 *   goal's, and that `building_type` when the goal names one.
 * - `factory_batch_finished`: `station.factory.batch.finished.v1` with that `blueprint_id`.
 * - `hub_sale`: `station.trade.trip.arrived.v1` with `released_credits` of at least 1, so a trip
 *   that only buys does not count.
 *
 * No goal kind matches a contract entry (decision D30).
 *
 * @example
 * journalEntryMatchOfGoal({ kind: 'building_upgraded', level: 3 })
 * // { eventType: 'station.building.upgrade.finalize.v1', metadataEquals: {},
 * //   metadataAtLeast: { level: 3 } }
 *
 * @param goal A goal of the config.
 * @returns The match the journal read model looks for.
 */
export function journalEntryMatchOfGoal(goal: DeepReadonly<ObjectiveGoal>): JournalEntryMatch {
  switch (goal.kind) {
    case 'rig_reaches_asteroid':
      return {
        eventType: 'station.mining.rig.arrived.v1',
        metadataEquals: NO_METADATA,
        metadataAtLeast: NO_METADATA,
      }
    case 'building_built':
      return {
        eventType: 'station.building.construction.completed.v1',
        metadataEquals: { building_type: goal.building_id },
        metadataAtLeast: NO_METADATA,
      }
    case 'building_upgraded':
      return {
        eventType: 'station.building.upgrade.finalize.v1',
        metadataEquals:
          goal.building_id === undefined ? NO_METADATA : { building_type: goal.building_id },
        metadataAtLeast: { level: goal.level },
      }
    case 'factory_batch_finished':
      return {
        eventType: 'station.factory.batch.finished.v1',
        metadataEquals: { blueprint_id: goal.blueprint_id },
        metadataAtLeast: NO_METADATA,
      }
    case 'hub_sale':
      return {
        eventType: 'station.trade.trip.arrived.v1',
        metadataEquals: NO_METADATA,
        metadataAtLeast: { released_credits: 1 },
      }
  }
}

/** What `readObjectiveProgress` needs. */
export interface ObjectiveProgressDeps {
  readonly journal: ObjectiveJournalReader
  /** The objectives of `gameconfig/objectives.json`, in the order of the file. */
  readonly objectives: DeepReadonly<ObjectiveDefinition[]>
}

/**
 * `GET /v1/objectives` for one player: every objective of the config, in its order, with the
 * instant of the earliest journal entry that completes it. An objective is done whatever the order
 * in which the player did them, and stays done: the cleanup of old entries keeps
 * the first one of each match (`deleteOldJournalEntries`).
 *
 * @param deps The journal read model and the objectives.
 * @param playerId The caller.
 * @returns The response body.
 */
export async function readObjectiveProgress(
  deps: ObjectiveProgressDeps,
  playerId: string,
): Promise<ObjectivesResponse> {
  const completedAt = await deps.journal.firstMatchedAt(
    playerId,
    deps.objectives.map((objective) => journalEntryMatchOfGoal(objective.goal)),
  )
  return {
    objectives: deps.objectives.map((objective, index) => {
      const at = completedAt[index] ?? null
      return {
        id: objective.id,
        title: objective.title,
        hint: objective.hint,
        completed_at: at === null ? null : new Date(at).toISOString(),
      }
    }),
  }
}
