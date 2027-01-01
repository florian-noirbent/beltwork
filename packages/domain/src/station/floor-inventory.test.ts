import { describe, expect, it } from 'vitest'
import { storageBuilding } from '../test-support/factory-jobs.js'
import { quantityMap } from '../test-support/quantity-map.js'
import { testStationRules as rules } from '../test-support/station-rules.js'
import { FloorInventory } from './floor-inventory.js'
import type { StationState } from './state.js'

/** A station whose storage holds 60 m3: 60 000 water. */
function floorInventory(rows: [string, number][]): FloorInventory {
  const state: StationState = {
    id: 'station-1',
    playerId: 'player-1',
    position: { x: 0, y: 0 },
    course: null,
    lastSimulatedAt: 0,
    buildings: [storageBuilding(1)],
    inventory: quantityMap(rows),
    tradeTrips: [],
    walletCredits: 0,
    transitCredits: 0,
    vipUntil: null,
    waitingBuilds: [],
    waitingTrips: [],
    incomingCrates: [],
    asteroids: new Map(),
    consumptionRemainders: new Map(),
    conditions: [],
    miningOperations: [],
  }
  return new FloorInventory(state, rules.storage)
}

describe('FloorInventory', () => {
  it('is over capacity only above it, as its amounts change', () => {
    const inventory = floorInventory([['water', 60_000]])
    const water = inventory.indexOf('water')
    expect(inventory.isOverCapacity()).toBe(false)
    inventory.add(water, 1)
    expect(inventory.isOverCapacity()).toBe(true)
    inventory.add(water, -1)
    expect(inventory.isOverCapacity()).toBe(false)
  })

  it('stays right after its use left the safe integer range', () => {
    const inventory = floorInventory([['water', Number.MAX_SAFE_INTEGER]])
    expect(inventory.isOverCapacity()).toBe(true)
    inventory.add(inventory.indexOf('water'), 60_000 - Number.MAX_SAFE_INTEGER)
    expect(inventory.isOverCapacity()).toBe(false)
  })

  it('keeps the rows in order, adds new ones after them and none for an amount of 0', () => {
    const inventory = floorInventory([
      ['water', 5],
      ['metals', 0],
    ])
    inventory.add(inventory.indexOf('wire_spools'), 0)
    expect(inventory.hasChanged()).toBe(false)
    const conductors = inventory.indexOf('conductors')
    inventory.add(inventory.indexOf('metal_plates'), 2)
    inventory.add(conductors, 1)
    expect([...inventory.toInventory()]).toEqual([
      ['water', 5],
      ['metals', 0],
      ['metal_plates', 2],
      ['conductors', 1],
    ])
  })
})
