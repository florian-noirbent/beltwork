import { JOURNAL_EVENT_TYPE_REGISTRY } from '@beltwork/contracts'
import type { ObjectiveDefinition } from '@beltwork/game-config'
import { describe, expect, it } from 'vitest'
import { repositoryGameConfig } from '../../test/testGameConfig.js'
import type { JournalEntryMatch, ObjectiveJournalReader } from '../ports/objective-journal.js'
import { journalEntryMatchOfGoal, readObjectiveProgress } from './objective-progress.js'

describe('journalEntryMatchOfGoal', () => {
  it('matches the arrival of any rig at its asteroid', () => {
    expect(journalEntryMatchOfGoal({ kind: 'rig_reaches_asteroid' })).toEqual({
      eventTypes: ['station.mining.rig.arrived.v1'],
      metadataEquals: {},
      metadataAtLeast: {},
    })
  })

  it('matches the construction of the named building', () => {
    expect(journalEntryMatchOfGoal({ kind: 'building_built', building_id: 'radiators' })).toEqual({
      eventTypes: ['station.building.construction.completed.v1'],
      metadataEquals: { building_type: 'radiators' },
      metadataAtLeast: {},
    })
  })

  it('matches an upgrade to at least the level, of the named building or of any', () => {
    expect(journalEntryMatchOfGoal({ kind: 'building_upgraded', level: 3 })).toEqual({
      eventTypes: ['station.building.upgrade.finalize.v1'],
      metadataEquals: {},
      metadataAtLeast: { level: 3 },
    })
    expect(
      journalEntryMatchOfGoal({ kind: 'building_upgraded', building_id: 'refinery', level: 2 }),
    ).toEqual({
      eventTypes: ['station.building.upgrade.finalize.v1'],
      metadataEquals: { building_type: 'refinery' },
      metadataAtLeast: { level: 2 },
    })
  })

  it('matches the first cycle or the batch of the named blueprint', () => {
    expect(
      journalEntryMatchOfGoal({
        kind: 'blueprint_produced',
        blueprint_id: 'refine_metal_plates',
      }),
    ).toEqual({
      eventTypes: ['station.factory.first_cycle.finished.v1', 'station.factory.batch.finished.v1'],
      metadataEquals: { blueprint_id: 'refine_metal_plates' },
      metadataAtLeast: {},
    })
  })

  it('matches an arrival at a hub that released sale proceeds', () => {
    expect(journalEntryMatchOfGoal({ kind: 'hub_sale' })).toEqual({
      eventTypes: ['station.trade.trip.arrived.v1'],
      metadataEquals: {},
      metadataAtLeast: { released_credits: 1 },
    })
  })

  it('never matches a contract entry with the objectives of the repository (decision D30)', () => {
    const contractTypes = Object.keys(JOURNAL_EVENT_TYPE_REGISTRY).filter((type) =>
      type.startsWith('station.contract.'),
    )
    expect(contractTypes).not.toEqual([])
    for (const objective of repositoryGameConfig.catalog.config.objectives.objectives) {
      for (const eventType of journalEntryMatchOfGoal(objective.goal).eventTypes) {
        expect(contractTypes).not.toContain(eventType)
      }
    }
  })
})

describe('readObjectiveProgress', () => {
  const objectives: ObjectiveDefinition[] = [
    {
      id: 'send_rig',
      title: 'Send a rig',
      hint: 'Open the Map.',
      goal: { kind: 'rig_reaches_asteroid' },
    },
    { id: 'first_sale', title: 'Sell', hint: 'Open the Market.', goal: { kind: 'hub_sale' } },
  ]
  const contractSteps: ObjectiveDefinition[] = [
    {
      id: 'make_parts',
      title: 'Make parts',
      hint: 'Open the Assembler.',
      goal: { kind: 'blueprint_produced', blueprint_id: 'assemble_station_parts' },
    },
  ]

  it('lists the objectives and the contract steps in the order of the config with the instant it was done', async () => {
    const asked: { playerId: string; matches: readonly JournalEntryMatch[] }[] = []
    const journal: ObjectiveJournalReader = {
      firstMatchedAt(playerId, matches) {
        asked.push({ playerId, matches })
        return Promise.resolve([
          null,
          Date.parse('2026-03-11T18:05:00.000Z'),
          Date.parse('2026-03-12T18:05:00.000Z'),
        ])
      },
    }

    await expect(
      readObjectiveProgress({ journal, objectives, contractSteps }, 'player-1'),
    ).resolves.toEqual({
      objectives: [
        {
          id: 'send_rig',
          title: 'Send a rig',
          hint: 'Open the Map.',
          goal_kind: 'rig_reaches_asteroid',
          building_id: null,
          blueprint_id: null,
          completed_at: null,
        },
        {
          id: 'first_sale',
          title: 'Sell',
          hint: 'Open the Market.',
          goal_kind: 'hub_sale',
          building_id: null,
          blueprint_id: null,
          completed_at: '2026-03-11T18:05:00.000Z',
        },
      ],
      contract_steps: [
        {
          id: 'make_parts',
          title: 'Make parts',
          hint: 'Open the Assembler.',
          goal_kind: 'blueprint_produced',
          building_id: null,
          blueprint_id: 'assemble_station_parts',
          completed_at: '2026-03-12T18:05:00.000Z',
        },
      ],
    })
    expect(asked).toEqual([
      {
        playerId: 'player-1',
        matches: [...objectives, ...contractSteps].map((objective) =>
          journalEntryMatchOfGoal(objective.goal),
        ),
      },
    ])
  })
})
