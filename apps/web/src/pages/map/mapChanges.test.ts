import { describe, expect, it } from 'vitest'
import {
  buildActiveMiningOperation,
  buildStationSnapshotResponse,
} from '../../test/fixtures/apiResponses'
import { toStationSnapshot } from '../../features/station/snapshotMapping'
import type { MarketTrip } from '../../features/market/marketModels'
import type { ActiveMiningOperationRow, MapAsteroid } from '../../types/app'
import { mapChanges, tripArrivals, type MapView } from './mapChanges'

const NOW = Date.parse('2026-01-01T12:00:00.000Z')
const [baseOperation] = toStationSnapshot(
  buildStationSnapshotResponse({ active_mining_operations: [buildActiveMiningOperation()] }),
).activeMiningOperations

function operation(overrides: Partial<ActiveMiningOperationRow>): ActiveMiningOperationRow {
  const now = new Date(NOW).toISOString()
  return { ...baseOperation, startedAt: now, phaseStartedAt: now, phaseFinishAt: now, ...overrides }
}

const asteroid: MapAsteroid = {
  id: 'a',
  x: 0,
  y: 0,
  drift: { x: 0, y: 0 },
  isScanned: false,
  inScanRange: true,
}

const trip: MarketTrip = {
  id: 't',
  destination: 'hub',
  hubId: 'h',
  phase: 'outbound',
  launchedAtMs: NOW,
  arriveAtMs: NOW + 1_000,
  returnAtMs: NOW + 2_000,
  transitCredits: 0,
  lines: [],
}

const empty: MapView = { operations: [], asteroids: [], trips: [] }

describe('mapChanges', () => {
  it('sees a launch, the start of the mining and the return of a rig', () => {
    const flying = { ...empty, operations: [operation({ status: 'flying_to_destination' })] }
    const mining = { ...empty, operations: [operation({ status: 'mining' })] }
    const returning = { ...empty, operations: [operation({ status: 'returning' })] }
    expect(mapChanges(empty, flying, NOW).launchedRigs).toHaveLength(1)
    expect(mapChanges(flying, flying, NOW).launchedRigs).toEqual([])
    expect(mapChanges(flying, mining, NOW).arrivedRigs).toHaveLength(1)
    expect(mapChanges(mining, returning, NOW)).toMatchObject({
      arrivedRigs: [],
      hasRigReturned: false,
    })
    expect(mapChanges(returning, empty, NOW).hasRigReturned).toBe(true)
  })

  it('leaves out what happened during an absence', () => {
    const later = NOW + 3_600_000
    const flying = { ...empty, operations: [operation({ status: 'flying_to_destination' })] }
    const mining = { ...empty, operations: [operation({ status: 'mining' })] }
    const returning = { ...empty, operations: [operation({ status: 'returning' })] }
    expect(mapChanges(empty, flying, later).launchedRigs).toEqual([])
    expect(mapChanges(flying, mining, later).arrivedRigs).toEqual([])
    expect(mapChanges(returning, empty, later).hasRigReturned).toBe(false)
    expect(mapChanges(empty, { ...empty, trips: [trip] }, later).launchedTrips).toEqual([])
  })

  it('sees a new trip, but not the trips of the first load', () => {
    const next = { ...empty, trips: [trip] }
    expect(mapChanges(empty, next, NOW).launchedTrips).toEqual([trip])
    expect(mapChanges({ ...empty, trips: null }, next, NOW).launchedTrips).toEqual([])
  })

  it('sees each scan, and an asteroid that left the map', () => {
    const view = (scannedAt?: string) => ({ ...empty, asteroids: [{ ...asteroid, scannedAt }] })
    expect(mapChanges(view(), view('1'), NOW).scanned).toHaveLength(1)
    expect(mapChanges(view('1'), view('2'), NOW).scanned).toHaveLength(1)
    expect(mapChanges(view('2'), view('2'), NOW).scanned).toEqual([])
    expect(mapChanges(empty, view('1'), NOW).scanned).toEqual([])
    expect(mapChanges(view('2'), empty, NOW).gone.map(({ id }) => id)).toEqual(['a'])
  })
})

describe('tripArrivals', () => {
  it('reports each arrival in one step of the clock', () => {
    expect(tripArrivals([trip], NOW, NOW + 999)).toEqual({ atDestination: [], atHome: [] })
    expect(tripArrivals([trip], NOW + 999, NOW + 1_000).atDestination).toEqual([trip])
    expect(tripArrivals([trip], NOW + 1_000, NOW + 1_999)).toEqual({
      atDestination: [],
      atHome: [],
    })
    expect(tripArrivals([trip], NOW + 1_999, NOW + 2_000).atHome).toEqual([trip])
  })
})
