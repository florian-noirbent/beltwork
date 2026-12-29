import { toQuantity, type MiningReturnReason } from '@beltwork/domain'
import { describe, expect, it } from 'vitest'
import { testGameCatalog } from '../test/testGameConfig.js'
import { toMiningJournalRecord } from './mining-journal-records.js'

const AT = Date.parse('2026-03-11T18:05:00.000Z')

describe('toMiningJournalRecord', () => {
  it.each([
    ['started_mining', 'info', 'Mining rig arrived at destination'],
    [
      'occupied_destination',
      'warning',
      'Mining rig turned back: another rig was already mining the asteroid. It comes home empty.',
    ],
    ['depleted_destination', 'warning', 'Mining rig arrived at a depleted destination!'],
  ] as const)('writes an arrival that %s', (outcome, importance, description) => {
    expect(
      toMiningJournalRecord(
        {
          kind: 'mining_rig_arrived',
          occurredAt: AT,
          operationId: 'op-1',
          asteroidId: 'asteroid-1',
          outcome,
        },
        testGameCatalog,
      ),
    ).toEqual({
      eventType: 'station.mining.rig.arrived.v1',
      importance,
      description,
      occurredAt: AT,
      metadata: { operation_id: 'op-1', asteroid_id: 'asteroid-1', outcome },
    })
  })

  it.each<[MiningReturnReason | null, string]>([
    ['cargo_full', 'Mining rig returned with full cargo: Metals x7, Water x3!'],
    [
      'asteroid_depleted',
      'Mining rig returned after depleting the asteroid with Metals x7, Water x3!',
    ],
    [null, 'Mining rig returned with Metals x7, Water x3!'],
    ['destination_occupied', 'Mining rig returned with Metals x7, Water x3!'],
  ])('writes a return with the reason %s', (returnReason, description) => {
    // The cargo keeps its order in the metadata; the text sorts by resource name.
    const cargo = new Map([
      ['water', toQuantity(3)],
      ['metals', toQuantity(7)],
    ])
    expect(
      toMiningJournalRecord(
        {
          kind: 'mining_rig_returned',
          occurredAt: AT,
          operationId: 'op-1',
          asteroidId: 'asteroid-1',
          returnReason,
          cargo,
        },
        testGameCatalog,
      ),
    ).toEqual({
      eventType: 'station.mining.rig.returned.v1',
      importance: 'important',
      description,
      occurredAt: AT,
      metadata: {
        operation_id: 'op-1',
        asteroid_id: 'asteroid-1',
        return_reason: returnReason,
        resources: [
          { resource_key: 'water', amount: 3 },
          { resource_key: 'metals', amount: 7 },
        ],
      },
    })
  })
})
