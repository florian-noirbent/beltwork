import type { StationState } from '@beltwork/domain'
import { describe, expect, it } from 'vitest'
import { testGameCatalog, testGameConfig } from '../test/testGameConfig.js'
import {
  IdempotencyKeyReusedError,
  settleStationOfPlayerIdempotently,
  type IdempotentRequest,
  type IdempotentSettleDeps,
} from './idempotent-command.js'
import type { IdempotencyKeyRecord } from './ports/idempotency-keys.js'
import type { StationCommand } from './settle-station.js'

/**
 * Unit tests of the idempotent command use case against in-memory ports. The Postgres adapter,
 * the HTTP header and the concurrency of two requests are covered by
 * `routes/idempotency.routes.test.ts`.
 */

const T0 = Date.parse('2026-03-11T18:00:00.000Z')

/** What the in-memory ports store: one station and the stored keys. */
type Store = {
  station: StationState | null
  keys: IdempotencyKeyRecord[]
}

/** The transaction handle of the in-memory ports: it records the port calls in order. */
type FakeTx = { calls: string[] }

/** The response of the commands in these tests: the station's building ids. */
type Response = { buildings: string[] }

function emptyStation(): StationState {
  return {
    id: 'station-1',
    playerId: 'player-1',
    position: { x: 0, y: 0 },
    miningOperations: [],
    lastSimulatedAt: T0,
    buildings: [],
    inventory: new Map(),
    tradeTrips: [],
    walletCredits: 0,
    transitCredits: 0,
    consumptionRemainders: new Map(),
    conditions: [],
  }
}

/** A command that adds a building in the next slot, refused when the id is taken. */
function addBuilding(id: string): StationCommand {
  return (state) => {
    if (state.buildings.some((building) => building.id === id)) {
      throw new Error('building exists')
    }
    const added = { id, buildingType: 'storage', slotIndex: state.buildings.length + 1, level: 1 }
    return { ...state, buildings: [...state.buildings, { ...added, upgrade: null, job: null }] }
  }
}

/**
 * In-memory ports over a store. `run` keeps a copy of the store and puts it back when the work
 * throws, as a rollback does.
 */
function inMemoryDeps(store: Store): { deps: IdempotentSettleDeps<FakeTx>; calls: string[][] } {
  const calls: string[][] = []
  const deps: IdempotentSettleDeps<FakeTx> = {
    transactions: {
      async run(work) {
        const before = { station: store.station, keys: [...store.keys] }
        const tx: FakeTx = { calls: [] }
        calls.push(tx.calls)
        try {
          return await work(tx)
        } catch (error) {
          Object.assign(store, before)
          throw error
        }
      },
      lockStation(tx, stationId) {
        tx.calls.push('lock')
        return Promise.resolve(store.station?.id === stationId)
      },
    },
    stations: {
      findStationIdOfPlayer(tx, playerId) {
        tx.calls.push('find station')
        return Promise.resolve(store.station?.playerId === playerId ? store.station.id : null)
      },
      load(tx, stationId) {
        tx.calls.push('load')
        return Promise.resolve(store.station?.id === stationId ? store.station : null)
      },
      save(tx, _loaded, next) {
        tx.calls.push('save')
        store.station = next
        return Promise.resolve()
      },
    },
    journal: {
      append: () => Promise.resolve(),
    },
    wakeSchedule: {
      schedule: () => Promise.resolve(),
    },
    netWorths: {
      save: () => Promise.resolve(),
    },
    netWorthValuation: testGameConfig.netWorthValuation,
    idempotencyKeys: {
      find(tx, playerId, key) {
        tx.calls.push('find key')
        const record = store.keys.find((row) => row.playerId === playerId && row.key === key)
        return Promise.resolve(
          record ? { requestHash: record.requestHash, response: record.response } : null,
        )
      },
      save(tx, record) {
        tx.calls.push('save key')
        store.keys.push(record)
        return Promise.resolve()
      },
      deleteCreatedBefore: () => Promise.reject(new Error('not used')),
    },
    stationRules: testGameConfig.stationRules,
    catalog: testGameCatalog,
    observeSettle: () => {},
  }
  return { deps, calls }
}

/** An idempotent request whose stored response is checked to be a `Response`. */
function keyed(key: string, requestHash = 'hash-a'): IdempotentRequest<Response> {
  return {
    key,
    route: 'POST /v1/test',
    requestHash,
    parseResponse: (stored) => {
      const response = stored as Response
      if (!Array.isArray(response.buildings)) {
        throw new Error('not a response')
      }
      return response
    },
  }
}

function runCommand(
  deps: IdempotentSettleDeps<FakeTx>,
  buildingId: string,
  idempotency: IdempotentRequest<Response> | null,
  effectiveAt = T0 + 1_000,
) {
  return settleStationOfPlayerIdempotently(
    deps,
    {
      playerId: 'player-1',
      effectiveAt,
      trigger: 'command',
      command: addBuilding(buildingId),
      idempotency,
    },
    (_tx, settled) =>
      Promise.resolve({ buildings: settled.state.buildings.map((building) => building.id) }),
  )
}

describe('settleStationOfPlayerIdempotently', () => {
  it('without a key, settles like settleStationOfPlayer and stores nothing', async () => {
    const store: Store = { station: emptyStation(), keys: [] }
    const { deps, calls } = inMemoryDeps(store)

    expect(await runCommand(deps, 'b-1', null)).toEqual({ buildings: ['b-1'] })

    expect(store.keys).toEqual([])
    expect(calls).toEqual([['find station', 'lock', 'load', 'save']])
  })

  it('with an unused key, locks the station before it reads the key, then runs and stores the response', async () => {
    const store: Store = { station: emptyStation(), keys: [] }
    const { deps, calls } = inMemoryDeps(store)

    expect(await runCommand(deps, 'b-1', keyed('key-1'))).toEqual({ buildings: ['b-1'] })

    expect(calls).toEqual([
      ['find station', 'lock', 'find key', 'lock', 'load', 'save', 'save key'],
    ])
    expect(store.keys).toEqual([
      {
        playerId: 'player-1',
        key: 'key-1',
        route: 'POST /v1/test',
        requestHash: 'hash-a',
        response: { buildings: ['b-1'] },
        createdAt: T0 + 1_000,
      },
    ])
  })

  it('replays the stored response for the same request without settling the station again', async () => {
    const store: Store = { station: emptyStation(), keys: [] }
    const { deps, calls } = inMemoryDeps(store)
    await runCommand(deps, 'b-1', keyed('key-1'))
    const stationAfterFirst = store.station

    // The command would now be refused; the replay does not run it.
    expect(await runCommand(deps, 'b-1', keyed('key-1'), T0 + 5_000)).toEqual({
      buildings: ['b-1'],
    })

    expect(calls[1]).toEqual(['find station', 'lock', 'find key'])
    expect(store.station).toBe(stationAfterFirst)
    expect(store.keys).toHaveLength(1)
  })

  it('refuses a key stored for another request, and changes nothing', async () => {
    const store: Store = { station: emptyStation(), keys: [] }
    const { deps } = inMemoryDeps(store)
    await runCommand(deps, 'b-1', keyed('key-1', 'hash-a'))
    const stationAfterFirst = store.station

    await expect(runCommand(deps, 'b-2', keyed('key-1', 'hash-b'))).rejects.toBeInstanceOf(
      IdempotencyKeyReusedError,
    )

    expect(store.station).toBe(stationAfterFirst)
    expect(store.keys).toHaveLength(1)
  })

  it('stores nothing for a refused command, so the same key may be sent again', async () => {
    const store: Store = { station: emptyStation(), keys: [] }
    const { deps } = inMemoryDeps(store)
    await runCommand(deps, 'b-1', null)

    await expect(runCommand(deps, 'b-1', keyed('key-1'))).rejects.toThrow('building exists')
    expect(store.keys).toEqual([])

    expect(await runCommand(deps, 'b-2', keyed('key-1'))).toEqual({ buildings: ['b-1', 'b-2'] })
    expect(store.keys).toHaveLength(1)
  })

  it('returns null and stores nothing for a player without a station', async () => {
    const store: Store = { station: null, keys: [] }
    const { deps, calls } = inMemoryDeps(store)

    expect(await runCommand(deps, 'b-1', keyed('key-1'))).toBeNull()

    expect(calls).toEqual([['find station']])
    expect(store.keys).toEqual([])
  })

  it('throws what parseResponse throws for a stored value that is not a response', async () => {
    const store: Store = {
      station: emptyStation(),
      keys: [
        {
          playerId: 'player-1',
          key: 'key-1',
          route: 'POST /v1/test',
          requestHash: 'hash-a',
          response: { shape: 'old' },
          createdAt: T0,
        },
      ],
    }
    const { deps } = inMemoryDeps(store)

    await expect(runCommand(deps, 'b-1', keyed('key-1'))).rejects.toThrow('not a response')
    expect(store.station?.buildings).toEqual([])
  })
})
