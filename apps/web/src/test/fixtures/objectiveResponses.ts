import type { Objective, ObjectivesResponse } from '@beltwork/contracts'

function buildObjective(overrides: Partial<Objective> = {}): Objective {
  return {
    id: 'send_rig',
    title: 'Send a mining rig',
    hint: 'Open the Map and deploy a mining rig.',
    blueprint_id: null,
    completed_at: null,
    ...overrides,
  }
}

/** Three objectives, of which the ids in `doneIds` are done. */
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
