import type { Objective, ObjectivesResponse } from '@beltwork/contracts'

/**
 * Builds one objective of `GET /v1/objectives`, not done by default.
 *
 * @param overrides Fields that replace the defaults.
 * @returns The objective.
 */
export function buildObjective(overrides: Partial<Objective> = {}): Objective {
  return {
    id: 'send_rig',
    title: 'Send a mining rig',
    hint: 'Open the Map and deploy a mining rig.',
    completed_at: null,
    ...overrides,
  }
}

/**
 * Builds a `GET /v1/objectives` body of three objectives, of which the ids in `doneIds` are done.
 *
 * @param doneIds Ids of the objectives that are done.
 * @returns The response body.
 */
export function buildObjectivesResponse(doneIds: readonly string[] = []): ObjectivesResponse {
  return {
    objectives: [
      buildObjective({ id: 'send_rig', title: 'Send a mining rig' }),
      buildObjective({
        id: 'build_radiators',
        title: 'Build Radiators',
        hint: 'Select an empty slot and build Radiators.',
      }),
      buildObjective({
        id: 'first_sale',
        title: 'Sell goods at a hub',
        hint: 'Open the Market and sell.',
      }),
    ].map((objective) =>
      doneIds.includes(objective.id)
        ? { ...objective, completed_at: '2026-03-11T18:05:00.000Z' }
        : objective,
    ),
  }
}
