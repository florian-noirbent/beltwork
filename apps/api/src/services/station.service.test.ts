import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { StationState } from '@beltwork/domain'
import type { LedgerTransaction } from '../application/ports/ledger.js'
import type { StationNetWorthRow } from '../application/ports/station-net-worths.js'
import {
  asteroid,
  domainEvents,
  miningOperations,
  stationBuildings,
  stationInventory,
  stations,
} from '../db/schema.js'
import type { Database } from '../db/client.js'
import { mapRules } from '../map/config.js'
import { createTestServices } from '../test/createTestServices.js'
import { TEST_CLOCK_START } from '../test/testClock.js'
import { repositoryGameConfig } from '../test/testGameConfig.js'
import { createTestLogger } from '../test/testLogger.js'

vi.mock('@beltwork/domain', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@beltwork/domain')>()),
  findPointWithFallback: vi.fn(),
}))

import { findPointWithFallback } from '@beltwork/domain'
import { createStationBuildingForPlayer, createStationForPlayer } from './station.service.js'

type FakeDbOptions = {
  stationPoints: Array<{ x: number; y: number }>
  asteroidPoints: Array<{ x: number; y: number }>
  insertedStationId: string | null
  existingStationId?: string | null
}

function createFakeDb(options: FakeDbOptions) {
  const captures: {
    insertedStationValues: {
      playerId: string
      x: number
      y: number
      spawnedAt: Date
      lastSimulatedAt: Date
    } | null
    insertedBuildingValues: Array<Record<string, unknown>> | null
    insertedInventoryValues: Array<{
      stationId: string
      resourceKey: string
      amount: number
    }> | null
    insertedEventValues: { payloadJson: unknown; dueAt: Date } | null
  } = {
    insertedStationValues: null,
    insertedBuildingValues: null,
    insertedInventoryValues: null,
    insertedEventValues: null,
  }

  const db = {
    select(selection: Record<string, unknown>) {
      return {
        from(table: unknown) {
          if (table === stations && 'x' in selection && 'y' in selection) {
            // The stations are read with their players, to leave out the inactive ones.
            const parked = {
              courseToX: null,
              courseToY: null,
              courseSpeed: null,
              courseStartedAt: null,
            }
            const rows = options.stationPoints.map((point) => ({ ...point, ...parked }))
            return { innerJoin: () => ({ where: () => Promise.resolve(rows) }) }
          }

          if (table === asteroid) {
            const standingStill = { driftX: 0, driftY: 0, createdAt: new Date(TEST_CLOCK_START) }
            const rows = options.asteroidPoints.map(({ x, y }) => ({
              startX: x,
              startY: y,
              ...standingStill,
            }))
            return { where: () => Promise.resolve(rows) }
          }

          // The subquery of `isOnMap`, which this fake never runs.
          if (table === miningOperations) {
            return { where: () => null }
          }

          if (table === stations && 'id' in selection) {
            return {
              where() {
                return {
                  limit() {
                    return Promise.resolve(
                      options.existingStationId ? [{ id: options.existingStationId }] : [],
                    )
                  },
                }
              },
            }
          }

          throw new Error('unexpected select.from invocation')
        },
      }
    },
    insert(table: unknown) {
      if (table === stations) {
        return {
          values(payload: {
            playerId: string
            x: number
            y: number
            spawnedAt: Date
            lastSimulatedAt: Date
          }) {
            captures.insertedStationValues = payload
            return {
              onConflictDoNothing() {
                return {
                  returning() {
                    return Promise.resolve(
                      options.insertedStationId ? [{ id: options.insertedStationId }] : [],
                    )
                  },
                }
              },
            }
          },
        }
      }

      if (table === stationBuildings) {
        return {
          values(payload: Array<Record<string, unknown>>) {
            captures.insertedBuildingValues = payload
            return Promise.resolve([])
          },
        }
      }

      if (table === stationInventory) {
        return {
          values(payload: Array<{ stationId: string; resourceKey: string; amount: number }>) {
            captures.insertedInventoryValues = payload
            return Promise.resolve([])
          },
        }
      }

      // The belt top-up that station creation asks for while the station scan guarantee is on.
      if (table === domainEvents) {
        return {
          values(payload: { payloadJson: unknown; dueAt: Date }) {
            captures.insertedEventValues = payload
            return { onConflictDoNothing: () => Promise.resolve([]) }
          },
        }
      }

      throw new Error('unexpected insert invocation')
    },
  }

  const fakeDb = {
    ...db,
    /** Runs the callback with the fake itself as the transaction. */
    transaction<T>(callback: (tx: typeof db) => Promise<T>): Promise<T> {
      return callback(db)
    },
  }

  // The fake implements only the query chains createStationForPlayer uses, so it is cast once here.
  return { db: fakeDb as unknown as Database, captures }
}

/** A ledger that records what station creation asks of it. */
function createFakeLedger() {
  const posted: LedgerTransaction[] = []
  const openedFor: string[] = []
  const playerAccounts = {
    wallet: { id: 'acc-wallet', balance: 0 },
    transit: { id: 'acc-transit', balance: 0 },
  }
  const ledger = {
    ...createTestServices().ledger,
    openPlayerAccounts: (_tx: unknown, playerId: string) => {
      openedFor.push(playerId)
      return Promise.resolve(playerAccounts)
    },
    findTreasuryAccountId: () => Promise.resolve('acc-treasury'),
    post: (_tx: unknown, transaction: LedgerTransaction) => {
      posted.push(transaction)
      return Promise.resolve({ transactionId: 'tx-1', postings: [] })
    },
  }
  return { ledger, posted, openedFor }
}

/**
 * A station repository whose `load` returns the created station as a bare state, and a net worth
 * store that records what station creation stores.
 */
function createFakeNetWorthPorts() {
  const saved: StationNetWorthRow[] = []
  const services = createTestServices()
  const stationRepository = {
    ...services.stationRepository,
    load: (_tx: unknown, stationId: string): Promise<StationState> =>
      Promise.resolve({
        id: stationId,
        playerId: 'player-of-' + stationId,
        position: { x: 0, y: 0 },
        course: null,
        lastSimulatedAt: TEST_CLOCK_START.getTime(),
        buildings: [],
        inventory: new Map(),
        consumptionRemainders: new Map(),
        conditions: [],
        miningOperations: [],
        tradeTrips: [],
        walletCredits: 750,
        transitCredits: 0,
        vipUntil: null,
        waitingBuilds: [],
        waitingTrips: [],
        incomingCrates: [],
        asteroids: new Map(),
      }),
  }
  const stationNetWorths = {
    save: (_tx: unknown, rows: readonly StationNetWorthRow[]) => {
      saved.push(...rows)
      return Promise.resolve()
    },
  }
  return { ports: { stationRepository, stationNetWorths }, saved }
}

describe('createStationForPlayer', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('uses map placement result for station insert and seeds startup buildings and inventory', async () => {
    const { db, captures } = createFakeDb({
      stationPoints: [{ x: 100, y: 100 }],
      asteroidPoints: [{ x: 1000, y: 1000 }],
      insertedStationId: 'st-new',
    })

    vi.mocked(findPointWithFallback).mockReturnValue({
      point: { x: 321, y: 654 },
      usedFallback: false,
    })

    const { ledger, posted, openedFor } = createFakeLedger()
    const netWorths = createFakeNetWorthPorts()
    // The repository's config, whose new station has its startup buildings (test/testGameConfig.ts).
    const stationId = await createStationForPlayer(
      createTestServices({ ...repositoryGameConfig, db, ledger, ...netWorths.ports }),
      'player-1',
    )

    expect(stationId).toBe('st-new')
    expect(captures.insertedStationValues).toEqual({
      playerId: 'player-1',
      x: 321,
      y: 654,
      spawnedAt: TEST_CLOCK_START,
      lastSimulatedAt: TEST_CLOCK_START,
    })

    expect(findPointWithFallback).toHaveBeenCalledTimes(1)
    const map = mapRules(repositoryGameConfig.catalog)
    const border = map.stationSpawnRules.minBorderDistance
    expect(border).toBeGreaterThan(0)
    expect(vi.mocked(findPointWithFallback).mock.calls[0]?.[0]).toMatchObject({
      worldBounds: {
        minX: map.worldBounds.minX + border,
        maxX: map.worldBounds.maxX - border,
        minY: map.worldBounds.minY + border,
        maxY: map.worldBounds.maxY - border,
      },
      maxAttempts: 5000,
      requiredRules: [{ points: map.hubPoints, minDistance: map.spawnConstraints.minHubDistance }],
      rules: [
        { points: [{ x: 100, y: 100 }], minDistance: map.stationSpawnRules.avoidOverlapRadius },
        {
          points: [{ x: 1000, y: 1000 }],
          minDistance: map.spawnConstraints.minStationToAsteroidDistance,
        },
      ],
      random01: Math.random,
    })

    expect(captures.insertedBuildingValues).toEqual(
      repositoryGameConfig.catalog.config.newStation.startup_buildings.map((building) => ({
        stationId: 'st-new',
        buildingType: building.building_id,
        slotIndex: building.slot_index,
        level: building.level,
        status: 'idle',
        createdAt: TEST_CLOCK_START,
        updatedAt: TEST_CLOCK_START,
      })),
    )
    expect(captures.insertedBuildingValues).not.toHaveLength(0)

    expect(captures.insertedInventoryValues).toEqual(
      repositoryGameConfig.catalog.config.newStation.startup_resources.map((resource) => ({
        stationId: 'st-new',
        resourceKey: resource.resource_key,
        amount: resource.amount,
      })),
    )

    expect(captures.insertedEventValues).toMatchObject({
      payloadJson: { trigger: 'station_created', station_id: 'st-new' },
      dueAt: TEST_CLOCK_START,
    })

    expect(openedFor).toEqual(['player-1'])
    // A new player starts without credits, so the treasury pays nothing.
    expect(posted).toEqual([])
    // The station as the repository loads it in the creation's transaction is counted last.
    expect(netWorths.saved).toEqual([
      {
        stationId: 'st-new',
        playerId: 'player-of-st-new',
        netWorth: {
          credits: 750,
          inventoryCredits: 0,
          freighterCargoCredits: 0,
          buildingsCredits: 0,
          totalCredits: 750,
        },
        updatedAt: TEST_CLOCK_START.getTime(),
      },
    ])
  })

  it('logs a warning when station spawn falls back to the hub distance alone', async () => {
    const { db } = createFakeDb({
      stationPoints: [],
      asteroidPoints: [],
      insertedStationId: 'st-fallback',
    })

    vi.mocked(findPointWithFallback).mockReturnValue({
      point: { x: 42, y: 24 },
      usedFallback: true,
    })

    const logger = createTestLogger()
    const { ledger } = createFakeLedger()
    await createStationForPlayer(
      createTestServices({ db, logger, ledger, ...createFakeNetWorthPorts().ports }),
      'player-2',
    )

    expect(logger.warn).toHaveBeenCalledWith(
      { playerId: 'player-2', maxAttempts: 5000, x: 42, y: 24 },
      'station_spawn_fallback',
    )
  })

  it('returns existing station id when insert conflicts and skips startup buildings, inventory, wallet and net worth', async () => {
    const { db, captures } = createFakeDb({
      stationPoints: [],
      asteroidPoints: [],
      insertedStationId: null,
      existingStationId: 'st-existing',
    })

    vi.mocked(findPointWithFallback).mockReturnValue({
      point: { x: 555, y: 777 },
      usedFallback: false,
    })

    const { ledger, posted, openedFor } = createFakeLedger()
    const netWorths = createFakeNetWorthPorts()
    const stationId = await createStationForPlayer(
      createTestServices({ db, ledger, ...netWorths.ports }),
      'player-3',
    )

    expect(stationId).toBe('st-existing')
    expect(netWorths.saved).toEqual([])
    expect(captures.insertedBuildingValues).toBeNull()
    expect(captures.insertedInventoryValues).toBeNull()
    expect(openedFor).toEqual([])
    expect(posted).toEqual([])
  })
})

describe('createStationBuildingForPlayer', () => {
  it('rejects out-of-range slot index', async () => {
    await expect(
      createStationBuildingForPlayer(createTestServices(), 'player-1', {
        buildingType: 'fusion_reactor',
        slotIndex: 11,
      }),
    ).rejects.toMatchObject({ message: 'invalid_slot_index' })
  })

  it('rejects unsupported building type', async () => {
    await expect(
      createStationBuildingForPlayer(createTestServices(), 'player-1', {
        buildingType: 'unknown_building',
        slotIndex: 1,
      }),
    ).rejects.toMatchObject({ message: 'unsupported_building_type' })
  })
})
