import type { ActiveMiningOperation } from '@beltwork/contracts'
import { miningRigCapacityForLevel, toQuantity, type StationState } from '@beltwork/domain'
import { describe, expect, it } from 'vitest'
import { testGameConfig } from '../test/testGameConfig.js'
import { toStationSnapshot, type StationSnapshotContext } from './station-snapshot.js'

const rigSlotScaling = testGameConfig.miningDockRig.rigSlotScaling

const station: StationState = {
  id: 'station-1',
  playerId: 'player-1',
  position: { x: 7, y: -3 },
  lastSimulatedAt: Date.parse('2026-03-11T18:00:00.000Z'),
  buildings: [
    { id: 'b-1', buildingType: 'mining_docks', slotIndex: 2, level: 3, upgrade: null, job: null },
    {
      id: 'b-2',
      buildingType: 'refinery',
      slotIndex: 5,
      level: 1,
      upgrade: {
        startedAt: Date.parse('2026-03-11T17:59:30.000Z'),
        finishAt: Date.parse('2026-03-11T18:00:30.000Z'),
      },
      job: null,
    },
  ],
  // Inserted out of order: the snapshot sorts by key.
  inventory: new Map([
    ['water', toQuantity(40)],
    ['metals', toQuantity(15)],
    ['metal_plates', toQuantity(0)],
    ['Zinc', toQuantity(2)],
  ]),
  tradeTrips: [],
  walletCredits: 0,
  transitCredits: 0,
}

const operation: ActiveMiningOperation = {
  id: 'op-1',
  asteroid_id: 'asteroid-1',
  status: 'mining',
  phase_started_at: '2026-03-11T17:50:00.000Z',
  phase_finish_at: '2026-03-11T18:10:00.000Z',
  return_origin_progress: null,
  quantity: 0,
  quantity_target: 300,
  cargo_capacity: 600,
  estimated_asteroid_remaining_units: 900,
  asteroid_remaining_units_at_launch: 1200,
}

const context: StationSnapshotContext = {
  buildableBuildings: [
    { id: 'refinery', name: 'Refinery' },
    { id: 'storage', name: 'Storage' },
    { id: 'mining_docks', name: 'Mining Docks' },
    { id: 'assembler', name: 'Assembler' },
  ],
  miningDockRig: { rigSlotScaling },
  activeMiningOperations: [operation],
}

describe('toStationSnapshot', () => {
  it('maps the aggregate to the snapshot contract', () => {
    expect(toStationSnapshot(station, context)).toEqual({
      id: 'station-1',
      x: 7,
      y: -3,
      inventory: [
        { resource_key: 'Zinc', amount: 2 },
        { resource_key: 'metal_plates', amount: 0 },
        { resource_key: 'metals', amount: 15 },
        { resource_key: 'water', amount: 40 },
      ],
      buildings: [
        {
          id: 'b-1',
          building_type: 'mining_docks',
          level: 3,
          status: 'idle',
          upgrade_finish_at: null,
          slot_index: 2,
        },
        {
          id: 'b-2',
          building_type: 'refinery',
          level: 1,
          status: 'upgrading',
          upgrade_finish_at: '2026-03-11T18:00:30.000Z',
          slot_index: 5,
        },
      ],
      mining_rig_capacity: miningRigCapacityForLevel(3, rigSlotScaling),
      active_mining_operations: [operation],
      buildable_buildings: [
        { id: 'storage', name: 'Storage' },
        { id: 'assembler', name: 'Assembler' },
      ],
    })
  })

  it('sends the keys in the order the API has always sent them', () => {
    expect(Object.keys(toStationSnapshot(station, context))).toEqual([
      'id',
      'x',
      'y',
      'inventory',
      'buildings',
      'mining_rig_capacity',
      'active_mining_operations',
      'buildable_buildings',
    ])
  })

  it('gives no rig capacity to a station without mining docks', () => {
    const withoutDocks: StationState = {
      ...station,
      buildings: station.buildings.filter((building) => building.buildingType !== 'mining_docks'),
    }

    expect(toStationSnapshot(withoutDocks, context).mining_rig_capacity).toBe(0)
  })

  it('shows docks under construction as constructing at level 0, with no rig capacity', () => {
    const finishAt = Date.parse('2026-03-11T18:05:00.000Z')
    const constructingDocks: StationState = {
      ...station,
      buildings: station.buildings.map((building) =>
        building.buildingType === 'mining_docks'
          ? { ...building, level: 0, upgrade: { startedAt: station.lastSimulatedAt, finishAt } }
          : building,
      ),
    }

    const snapshot = toStationSnapshot(constructingDocks, context)

    expect(snapshot.buildings[0]).toEqual({
      id: 'b-1',
      building_type: 'mining_docks',
      level: 0,
      status: 'constructing',
      upgrade_finish_at: '2026-03-11T18:05:00.000Z',
      slot_index: 2,
    })
    expect(snapshot.mining_rig_capacity).toBe(0)
    expect(snapshot.buildable_buildings.map((building) => building.id)).not.toContain(
      'mining_docks',
    )
  })

  it('maps an empty station', () => {
    const empty: StationState = { ...station, buildings: [], inventory: new Map() }

    const snapshot = toStationSnapshot(empty, { ...context, activeMiningOperations: [] })

    expect(snapshot.inventory).toEqual([])
    expect(snapshot.buildings).toEqual([])
    expect(snapshot.active_mining_operations).toEqual([])
    expect(snapshot.buildable_buildings).toEqual(context.buildableBuildings)
  })
})
