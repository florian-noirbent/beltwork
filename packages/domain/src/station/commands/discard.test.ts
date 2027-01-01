import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { expectDomainError } from '../../test-support/expect-domain-error.js'
import { quantityMap } from '../../test-support/quantity-map.js'
import type { StationState } from '../state.js'
import { discardGoods } from './discard.js'

const station: StationState = {
  id: 'station-1',
  playerId: 'player-1',
  position: { x: 0, y: 0 },
  course: null,
  lastSimulatedAt: 60_000,
  buildings: [],
  inventory: quantityMap([
    ['metals', 500],
    ['water', 7],
    ['conductors', 0],
  ]),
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

describe('discardGoods', () => {
  it('takes the units out of the inventory and changes nothing else', () => {
    expect(discardGoods(station, 'metals', 200)).toEqual({
      ok: true,
      discarded: 200,
      state: {
        ...station,
        inventory: quantityMap([
          ['metals', 300],
          ['water', 7],
          ['conductors', 0],
        ]),
      },
    })
    expect(station.inventory.get('metals')).toBe(500)
  })

  it('takes what is left when the station holds less than the amount asked for', () => {
    const result = discardGoods(station, 'water', 10)

    expect(result).toMatchObject({ ok: true, discarded: 7 })
    expect(result.ok && result.state.inventory.get('water')).toBe(0)
  })

  it.each(['conductors', 'unknown_resource'])(
    'refuses a discard of %s, which the station does not hold',
    (resourceKey) => {
      expect(discardGoods(station, resourceKey, 1)).toEqual({
        ok: false,
        refusal: { code: 'insufficient_inventory' },
      })
    },
  )

  it.each([0, -1, 1.5, Number.NaN])('throws invalid_quantity for an amount of %s', (amount) => {
    expectDomainError(() => discardGoods(station, 'metals', amount), 'invalid_quantity')
  })

  it('never loses or makes a unit: what is left and what was discarded add up to what was held', async () => {
    const amount = fc.integer({ min: 1, max: 1_000 })
    await fc.assert(
      fc.property(amount, amount, (held, asked) => {
        const result = discardGoods(
          { ...station, inventory: quantityMap([['metals', held]]) },
          'metals',
          asked,
        )

        expect(result.ok).toBe(true)
        if (result.ok) {
          expect(result.discarded).toBe(Math.min(held, asked))
          expect((result.state.inventory.get('metals') ?? 0) + result.discarded).toBe(held)
        }
      }),
    )
  })
})
