import { beforeEach, describe, expect, it, vi } from 'vitest'
import { asteroid, stationInventory, stations } from '../db/schema.js'
import type { Database } from '../db/client.js'
import { mapRules } from '../map/config.js'
import { createTestServices } from '../test/createTestServices.js'
import { TEST_CLOCK_START } from '../test/testClock.js'
import { testGameCatalog } from '../test/testGameConfig.js'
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
    insertedInventoryValues: Array<{
      stationId: string
      resourceKey: string
      amount: string
    }> | null
  } = {
    insertedStationValues: null,
    insertedInventoryValues: null,
  }

  const db = {
    select(selection: Record<string, unknown>) {
      return {
        from(table: unknown) {
          if (table === stations && 'x' in selection && 'y' in selection) {
            return Promise.resolve(options.stationPoints)
          }

          if (table === asteroid && 'x' in selection && 'y' in selection) {
            return Promise.resolve(options.asteroidPoints)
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

      if (table === stationInventory) {
        return {
          values(payload: Array<{ stationId: string; resourceKey: string; amount: string }>) {
            captures.insertedInventoryValues = payload
            return Promise.resolve([])
          },
        }
      }

      throw new Error('unexpected insert invocation')
    },
  }

  // The fake implements only the query chains createStationForPlayer uses, so it is cast once here.
  return { db: db as unknown as Database, captures }
}

describe('createStationForPlayer', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('uses map placement result for station insert and seeds startup inventory', async () => {
    const { db, captures } = createFakeDb({
      stationPoints: [{ x: 100, y: 100 }],
      asteroidPoints: [{ x: 1000, y: 1000 }],
      insertedStationId: 'st-new',
    })

    vi.mocked(findPointWithFallback).mockReturnValue({
      point: { x: 321, y: 654 },
      usedFallback: false,
    })

    const stationId = await createStationForPlayer(createTestServices({ db }), 'player-1')

    expect(stationId).toBe('st-new')
    expect(captures.insertedStationValues).toEqual({
      playerId: 'player-1',
      x: 321,
      y: 654,
      spawnedAt: TEST_CLOCK_START,
      lastSimulatedAt: TEST_CLOCK_START,
    })

    expect(findPointWithFallback).toHaveBeenCalledTimes(1)
    const map = mapRules(testGameCatalog)
    expect(vi.mocked(findPointWithFallback).mock.calls[0]?.[0]).toMatchObject({
      worldBounds: map.worldBounds,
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

    expect(captures.insertedInventoryValues).toEqual(
      testGameCatalog.config.newStation.startup_resources.map((resource) => ({
        stationId: 'st-new',
        resourceKey: resource.resource_key,
        amount: String(resource.amount),
      })),
    )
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
    await createStationForPlayer(createTestServices({ db, logger }), 'player-2')

    expect(logger.warn).toHaveBeenCalledWith(
      { playerId: 'player-2', maxAttempts: 5000, x: 42, y: 24 },
      'station_spawn_fallback',
    )
  })

  it('returns existing station id when insert conflicts and skips startup inventory insert', async () => {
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

    const stationId = await createStationForPlayer(createTestServices({ db }), 'player-3')

    expect(stationId).toBe('st-existing')
    expect(captures.insertedInventoryValues).toBeNull()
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
