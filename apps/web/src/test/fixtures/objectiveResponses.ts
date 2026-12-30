import type { Objective, ObjectivesResponse } from '@beltwork/contracts'

function buildObjective(overrides: Partial<Objective> = {}): Objective {
  return {
    id: 'send_rig',
    title: 'Send a mining rig',
    hint: 'Open the Map and deploy a mining rig.',
    goal_kind: 'rig_reaches_asteroid',
    building_id: null,
    blueprint_id: null,
    completed_at: null,
    ...overrides,
  }
}

/** Three objectives and two contract steps, of which the ids in `doneIds` are done. */
export function buildObjectivesResponse(doneIds: readonly string[] = []): ObjectivesResponse {
  const withProgress = (objective: Objective): Objective =>
    doneIds.includes(objective.id)
      ? { ...objective, completed_at: '2026-03-11T18:05:00.000Z' }
      : objective
  return {
    objectives: [
      buildObjective({ id: 'send_rig', title: 'Send a mining rig' }),
      buildObjective({
        id: 'build_radiators',
        goal_kind: 'building_built',
        building_id: 'radiators',
        title: 'Build Radiators',
        hint: 'Select an empty slot and build Radiators.',
      }),
      buildObjective({
        id: 'first_sale',
        goal_kind: 'hub_sale',
        title: 'Sell goods at a hub',
        hint: 'Open the Market and sell.',
      }),
    ].map(withProgress),
    contract_steps: [
      buildObjective({
        id: 'build_assembler',
        goal_kind: 'building_built',
        building_id: 'assembler',
        title: 'Build an Assembler',
        hint: 'Select an empty slot and build an Assembler.',
      }),
      buildObjective({
        id: 'open_contracts',
        goal_kind: 'building_upgraded',
        building_id: 'trade_dock',
        title: 'Upgrade the Trade Dock to level 5',
        hint: 'Select the Trade Dock and upgrade it.',
      }),
    ].map(withProgress),
  }
}

export const FIRST_SESSION_IDS = ['send_rig', 'build_radiators', 'first_sale'] as const
