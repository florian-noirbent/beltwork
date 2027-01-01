import { describe, expect, it } from 'vitest'
import type { WaitingBuild } from '../../construction/waiting-build.js'
import { quantityMap } from '../../test-support/quantity-map.js'
import { assertStationState, type StationBuildingState, type StationState } from '../state.js'
import { moveStationBuilding } from './move.js'

const AT = 1_000_000

const storage: StationBuildingState = {
  id: 'b-storage',
  buildingType: 'storage',
  slotIndex: 1,
  level: 2,
  upgrade: { startedAt: AT - 1, finishAt: AT + 60_000 },
  job: null,
}
const reactor: StationBuildingState = {
  id: 'b-reactor',
  buildingType: 'fusion_reactor',
  slotIndex: 5,
  level: 1,
  upgrade: null,
  job: null,
}

const station: StationState = {
  id: 'station-1',
  playerId: 'player-1',
  position: { x: 0, y: 0 },
  course: null,
  lastSimulatedAt: AT,
  buildings: [storage, reactor],
  waitingBuilds: [],
  inventory: quantityMap([['metals', 10]]),
  consumptionRemainders: new Map(),
  conditions: [],
  miningOperations: [],
  waitingTrips: [],
  incomingCrates: [],
  asteroids: new Map(),
  tradeTrips: [],
  walletCredits: 0,
  transitCredits: 0,
  vipUntil: null,
}

function move(state: StationState, buildingId: string, slotIndex: number): StationState {
  const result = moveStationBuilding(state, buildingId, slotIndex)
  if (!result.ok) {
    throw new Error(result.refusal.code)
  }
  assertStationState(result.state)
  return result.state
}

describe('moveStationBuilding', () => {
  it('moves a building to an empty slot, with its running upgrade', () => {
    expect(move(station, 'b-storage', 8)).toEqual({
      ...station,
      buildings: [reactor, { ...storage, slotIndex: 8 }],
    })
  })

  it('swaps two buildings and changes nothing else', () => {
    const swapped = move(station, 'b-storage', 5)

    expect(swapped).toEqual({
      ...station,
      buildings: [
        { ...reactor, slotIndex: 1 },
        { ...storage, slotIndex: 5 },
      ],
    })
    expect(move(swapped, 'b-storage', 1)).toEqual(station)
  })

  it('swaps with a waiting construction, and moves the waiting upgrades of the building', () => {
    const job = (buildingId: string, slotIndex: number, level: number): WaitingBuild => ({
      id: `job-${buildingId}`,
      buildingId,
      buildingType: buildingId.slice(2),
      slotIndex,
      level,
    })
    const waiting = {
      ...station,
      waitingBuilds: [job('b-storage', 1, 4), job('b-scanner', 7, 1)],
    }

    const moved = move(waiting, 'b-storage', 7)

    expect(moved.buildings).toEqual([reactor, { ...storage, slotIndex: 7 }])
    expect(moved.waitingBuilds).toEqual([job('b-storage', 7, 4), job('b-scanner', 1, 1)])
  })

  it('keeps the state when the building already stands there', () => {
    expect(move(station, 'b-storage', 1)).toBe(station)
  })

  it('refuses a building that the station does not have', () => {
    expect(moveStationBuilding(station, 'b-other', 2)).toEqual({
      ok: false,
      refusal: { code: 'building_not_found' },
    })
  })
})
