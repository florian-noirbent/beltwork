import type { HubTradeTrip, MiningOperation, StationState } from '@beltwork/domain'
import { describe, expect, it } from 'vitest'
import { assertSuccessor, creditMovesBetween } from './station-successor.js'

const AT = Date.parse('2027-01-06T12:00:00.000Z')
const LEG_MS = 900_000

const OPERATION: MiningOperation = {
  id: 'operation-1',
  asteroidId: 'asteroid-1',
  asteroidTemplateId: 'template-1',
  phase: 'flying_to_destination',
  startedAt: AT,
  phaseStartedAt: AT,
  phaseFinishAt: AT + 60_000,
  completedAt: null,
  cargoCapacity: 100,
  travelMs: 60_000,
  miningRateUnitsPerMin: 10,
  quantity: 0,
  quantityTarget: 100,
  returnReason: null,
  estimatedAsteroidRemainingUnits: 500,
  asteroidRemainingUnitsAtLaunch: 500,
}

/** Leaves 855 credits in transit: 900 less a commission of 45. */
const SALE_TRIP: HubTradeTrip = {
  id: 'trip-sale',
  destination: 'hub',
  hubId: 'hub-1',
  phase: 'outbound',
  launchedAt: AT,
  arriveAt: AT + LEG_MS,
  returnAt: AT + 2 * LEG_MS,
  lines: [
    { resourceId: 'metals', side: 'sale', quantity: 10, totalCredits: 900, commissionCredits: 45 },
  ],
}
/** Takes 300 credits from the wallet and leaves nothing in transit. */
const PURCHASE_TRIP: HubTradeTrip = {
  ...SALE_TRIP,
  id: 'trip-purchase',
  launchedAt: AT + LEG_MS,
  arriveAt: AT + 2 * LEG_MS,
  returnAt: AT + 3 * LEG_MS,
  lines: [
    { resourceId: 'water', side: 'purchase', quantity: 3, totalCredits: 300, commissionCredits: 0 },
  ],
}

const loaded: StationState = {
  id: 'station-1',
  playerId: 'player-1',
  position: { x: 120, y: -45 },
  course: null,
  lastSimulatedAt: AT,
  buildings: [],
  inventory: new Map(),
  miningOperations: [OPERATION],
  tradeTrips: [SALE_TRIP],
  walletCredits: 1_000,
  transitCredits: 855,
  vipUntil: null,
  waitingBuilds: [],
  waitingTrips: [],
  incomingCrates: [],
  asteroids: new Map(),
  consumptionRemainders: new Map(),
  conditions: [],
}

describe('assertSuccessor', () => {
  it('accepts the loaded state itself', () => {
    expect(() => assertSuccessor(loaded, loaded)).not.toThrow()
  })

  it('accepts another position at the end of a course', () => {
    const drifting = {
      ...loaded,
      course: { to: { x: 0, y: 0 }, speedUnitsPerHour: 4, startedAt: AT },
    }
    const parked = { ...loaded, position: { x: 0, y: 0 } }
    expect(() => assertSuccessor(drifting, parked)).not.toThrow()
  })

  it.each<[string, Partial<StationState>, RegExp]>([
    ['another owner', { playerId: 'player-2' }, /id and owner of a station never change/],
    ['another position while parked', { position: { x: 0, y: 0 } }, /only a course moves it/],
    ['an earlier instant', { lastSimulatedAt: AT - 1 }, /back in time/],
    ['a dropped operation', { miningOperations: [] }, /without its mining operation operation-1/],
    [
      'a changed launch',
      { miningOperations: [{ ...OPERATION, cargoCapacity: 101 }] },
      /with another asteroid, launch instant, cargo capacity/,
    ],
  ])('refuses %s', (_name, change, message) => {
    expect(() => assertSuccessor(loaded, { ...loaded, ...change })).toThrow(message)
  })
})

describe('creditMovesBetween', () => {
  const next: StationState = {
    ...loaded,
    lastSimulatedAt: AT + LEG_MS,
    tradeTrips: [{ ...SALE_TRIP, phase: 'returning' }, PURCHASE_TRIP],
    walletCredits: 1_000 + 855 - 300,
    transitCredits: 0,
    vipUntil: null,
    waitingBuilds: [],
    waitingTrips: [],
    incomingCrates: [],
    asteroids: new Map(),
  }

  it('returns the release of an arrived trip and the commit of an added one', () => {
    expect(creditMovesBetween(loaded, next)).toEqual({
      releases: [{ tripId: 'trip-sale', credits: 855, effectiveAt: AT + LEG_MS }],
      commits: [PURCHASE_TRIP],
    })
  })

  it('refuses balances that the releases and commits do not explain', () => {
    expect(() => creditMovesBetween(loaded, { ...next, walletCredits: 1_556 })).toThrow(
      /wallet 1000 to 1556 and transit 855 to 0 do not match the 855 credits/,
    )
    expect(() => creditMovesBetween(loaded, { ...next, transitCredits: 1 })).toThrow(/do not match/)
  })
})
