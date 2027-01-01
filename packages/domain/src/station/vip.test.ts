import { describe, expect, it } from 'vitest'
import { storageBuilding } from '../test-support/factory-jobs.js'
import { testStationRules as rules } from '../test-support/station-rules.js'
import { nextChangeAt } from './next-change.js'
import { simulateStation } from './simulate.js'
import type { StationState } from './state.js'
import { launchedCraft } from './vip-speed.js'
import { isVip } from './vip.js'
import { nextWakeAt } from './wake.js'

const AT = Date.UTC(2027, 0, 4)
const HOUR_MS = 3_600_000

function station(vipUntil: number | null): StationState {
  return {
    id: 'station-1',
    playerId: 'player-1',
    position: { x: 0, y: 0 },
    course: null,
    miningOperations: [],
    lastSimulatedAt: AT,
    buildings: [storageBuilding(1)],
    inventory: new Map(),
    tradeTrips: [],
    walletCredits: 0,
    transitCredits: 0,
    vipUntil,
    consumptionRemainders: new Map(),
    conditions: [],
    waitingBuilds: [],
    waitingTrips: [],
    incomingCrates: [],
    asteroids: new Map(),
  }
}

describe('VIP', () => {
  it('lasts up to the end of the paid time, that instant excluded', () => {
    expect(isVip(station(null), AT)).toBe(false)
    expect(isVip(station(AT + 1), AT)).toBe(true)
    expect(isVip(station(AT), AT)).toBe(false)
  })

  it('makes a craft that leaves during VIP faster', () => {
    const craft = { cargoUnits: 5, moveSpeedUnitsPerMin: 300 }
    expect(launchedCraft(craft, station(AT + 1), AT, rules.vip)).toEqual({
      cargoUnits: 5,
      moveSpeedUnitsPerMin: 300 * rules.vip.shipSpeedMultiplier,
    })
    expect(launchedCraft(craft, station(AT), AT, rules.vip)).toEqual(craft)
  })

  it('writes one journal entry when it ends, wherever a settle stops', () => {
    const end = AT + HOUR_MS
    const vip = station(end)
    expect(nextChangeAt(vip, rules)).toBe(end)
    expect(nextWakeAt(vip, rules)).toBe(end)

    const atEnd = simulateStation(vip, AT, end, rules)
    expect(atEnd.journal).toEqual([{ kind: 'vip_ended', occurredAt: end }])
    expect(simulateStation(atEnd.state, end, end + HOUR_MS, rules).journal).toEqual([])
    expect(simulateStation(vip, AT, end + HOUR_MS, rules).journal).toEqual(atEnd.journal)
  })
})
