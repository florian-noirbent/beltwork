import { describe, expect, it } from 'vitest'
import { expectDomainError } from '../../test-support/expect-domain-error.js'
import { quantityMap } from '../../test-support/quantity-map.js'
import type { StationState } from '../state.js'
import { receiveGoods } from './receive.js'

const station: StationState = {
  id: 'station-1',
  playerId: 'player-1',
  position: { x: 0, y: 0 },
  course: null,
  lastSimulatedAt: 60_000,
  buildings: [],
  inventory: quantityMap([['metals', 500]]),
  consumptionRemainders: new Map(),
  conditions: [],
  miningOperations: [],
  tradeTrips: [],
  walletCredits: 40,
  transitCredits: 0,
  vipUntil: null,
  waitingBuilds: [],
  waitingTrips: [],
  incomingCrates: [],
  asteroids: new Map(),
}

describe('receiveGoods', () => {
  it('adds to what the station holds, whatever its storage, and changes nothing else', () => {
    expect(
      receiveGoods(station, [
        ['metals', 50],
        ['water', 200],
      ]),
    ).toEqual({
      ...station,
      inventory: quantityMap([
        ['metals', 550],
        ['water', 200],
      ]),
    })
    expect(station.inventory.get('metals')).toBe(500)
  })

  it.each([-1, 1.5, Number.NaN])('throws invalid_quantity for an amount of %s', (amount) => {
    expectDomainError(() => receiveGoods(station, [['metals', amount]]), 'invalid_quantity')
  })
})
