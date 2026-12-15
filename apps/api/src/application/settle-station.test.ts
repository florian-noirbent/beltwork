import { toQuantity, type StationState } from '@beltwork/domain'
import { describe, expect, it } from 'vitest'
import { testGameCatalog, testGameConfig } from '../test/testGameConfig.js'
import type { StationJournalRecord } from './ports/station-journal.js'
import {
  settleStation,
  settleStationOfPlayer,
  type SettleObservation,
  type SettleStationDeps,
  type StationCommand,
  startPassOnly,
} from './settle-station.js'

/**
 * Unit tests of the settle use case against in-memory ports. The Postgres adapters and the routes
 * are covered by `services/settle-station.test.ts`.
 */

const T0 = Date.parse('2026-03-11T18:00:00.000Z')
const UPGRADE_MS = 60_000

/** What the in-memory ports store: one station, its journal and its wake row. */
type Store = {
  station: StationState | null
  journal: StationJournalRecord[]
  wakeAt: number | null
}

/** The transaction handle of the in-memory ports: it records the port calls in order. */
type FakeTx = { calls: string[] }

function storageStation(overrides: Partial<StationState> = {}): StationState {
  return {
    id: 'station-1',
    playerId: 'player-1',
    position: { x: 0, y: 0 },
    lastSimulatedAt: T0,
    buildings: [
      {
        id: 'b-storage',
        buildingType: 'storage',
        slotIndex: 1,
        level: 1,
        upgrade: { startedAt: T0, finishAt: T0 + UPGRADE_MS },
        job: null,
      },
    ],
    inventory: new Map([['metals', toQuantity(5)]]),
    ...overrides,
  }
}

/**
 * In-memory ports over a store. `run` keeps a copy of the store and puts it back when the work
 * throws, as a rollback does. `failOn` makes one port method throw.
 */
function inMemoryDeps(store: Store, options: { failOn?: string } = {}) {
  const observations: SettleObservation[] = []
  let lastTx: FakeTx | undefined

  const call = (tx: FakeTx, name: string) => {
    tx.calls.push(name)
    if (options.failOn === name) {
      throw new Error(`${name} failed`)
    }
  }

  const deps: SettleStationDeps<FakeTx> = {
    transactions: {
      async run(work) {
        const before = { ...store, journal: [...store.journal] }
        lastTx = { calls: [] }
        try {
          return await work(lastTx)
        } catch (error) {
          Object.assign(store, before)
          throw error
        }
      },
      lockStation(tx, stationId) {
        call(tx, 'lock')
        return Promise.resolve(store.station?.id === stationId)
      },
    },
    stations: {
      findStationIdOfPlayer(tx, playerId) {
        call(tx, 'find')
        return Promise.resolve(store.station?.playerId === playerId ? store.station.id : null)
      },
      load(tx, stationId) {
        call(tx, 'load')
        return Promise.resolve(store.station?.id === stationId ? store.station : null)
      },
      save(tx, loaded, next) {
        call(tx, 'save')
        expect(store.station).toBe(loaded)
        store.station = next
        return Promise.resolve()
      },
    },
    journal: {
      append(tx, _station, records) {
        call(tx, 'journal')
        store.journal.push(...records)
        return Promise.resolve()
      },
    },
    wakeSchedule: {
      schedule(tx, _stationId, dueAt) {
        call(tx, 'wake')
        store.wakeAt = dueAt
        return Promise.resolve()
      },
    },
    stationRules: testGameConfig.stationRules,
    catalog: testGameCatalog,
    observeSettle: (observation) => observations.push(observation),
  }

  return { deps, observations, lastTx: () => lastTx }
}

const storageName = testGameCatalog.buildingsById.get('storage')?.name ?? 'storage'

describe('settleStation', () => {
  it('locks, loads, simulates to the effective time, then saves, writes the journal and the wake', async () => {
    const store: Store = { station: storageStation(), journal: [], wakeAt: T0 + UPGRADE_MS }
    const { deps, observations } = inMemoryDeps(store)
    const tx: FakeTx = { calls: [] }

    const settled = await settleStation(deps, tx, {
      stationId: 'station-1',
      effectiveAt: T0 + 90_000,
      trigger: 'read',
    })

    expect(tx.calls).toEqual(['lock', 'load', 'save', 'journal', 'wake'])
    expect(settled?.state.lastSimulatedAt).toBe(T0 + 90_000)
    expect(settled?.state.buildings[0]).toMatchObject({ level: 2, upgrade: null })
    expect(settled?.nextChangeAt).toBeNull()
    expect(store.station).toBe(settled?.state)
    expect(store.wakeAt).toBeNull()
    // Dated at the upgrade's finish, not at the settle instant.
    expect(store.journal).toEqual([
      {
        eventType: 'station.building.upgrade.finalize.v1',
        importance: 'important',
        description: `${storageName} upgraded to level 2!`,
        occurredAt: T0 + UPGRADE_MS,
        metadata: { building_type: 'storage', level: 2 },
      },
    ])
    expect(observations).toEqual([
      { trigger: 'read', result: 'settled', seconds: expect.any(Number) as number },
    ])
  })

  it('keeps the wake row at the next change when nothing is due yet', async () => {
    const store: Store = { station: storageStation(), journal: [], wakeAt: null }
    const { deps } = inMemoryDeps(store)

    const settled = await settleStation(
      deps,
      { calls: [] },
      { stationId: 'station-1', effectiveAt: T0 + 30_000, trigger: 'event' },
    )

    expect(settled?.state.buildings[0]).toMatchObject({ level: 1 })
    expect(settled?.journal).toEqual([])
    expect(store.wakeAt).toBe(T0 + UPGRADE_MS)
    expect(store.journal).toEqual([])
  })

  it('never moves the station back in time', async () => {
    const loaded = storageStation({ lastSimulatedAt: T0 + 30_000 })
    const store: Store = { station: loaded, journal: [], wakeAt: null }
    const { deps } = inMemoryDeps(store)

    const settled = await settleStation(
      deps,
      { calls: [] },
      { stationId: 'station-1', effectiveAt: T0, trigger: 'event' },
    )

    expect(settled?.state.lastSimulatedAt).toBe(T0 + 30_000)
    expect(settled?.state.buildings).toEqual(loaded.buildings)
  })

  it('applies the command to the settled state at the settle instant', async () => {
    const store: Store = { station: storageStation(), journal: [], wakeAt: null }
    const { deps } = inMemoryDeps(store)
    const seen: Array<{ level: number; at: number }> = []
    const restartUpgrade: StationCommand = (state, at) => {
      seen.push({ level: state.buildings[0]?.level ?? 0, at })
      return {
        ...state,
        buildings: state.buildings.map((building) => ({
          ...building,
          upgrade: { startedAt: at, finishAt: at + UPGRADE_MS },
        })),
      }
    }

    const settled = await settleStation(
      deps,
      { calls: [] },
      {
        stationId: 'station-1',
        effectiveAt: T0 + 90_000,
        trigger: 'command',
        command: restartUpgrade,
      },
    )

    // The command saw the completed upgrade, and the wake follows the new one.
    expect(seen).toEqual([{ level: 2, at: T0 + 90_000 }])
    expect(settled?.nextChangeAt).toBe(T0 + 90_000 + UPGRADE_MS)
    expect(store.wakeAt).toBe(T0 + 90_000 + UPGRADE_MS)
    expect(store.journal).toHaveLength(1)
  })

  it('writes nothing and rethrows when the command rejects', async () => {
    const loaded = storageStation()
    const store: Store = { station: loaded, journal: [], wakeAt: T0 + UPGRADE_MS }
    const { deps, observations } = inMemoryDeps(store)
    const tx: FakeTx = { calls: [] }
    const refusal = new Error('building_already_upgrading')

    await expect(
      settleStation(deps, tx, {
        stationId: 'station-1',
        effectiveAt: T0 + 90_000,
        trigger: 'command',
        command: () => {
          throw refusal
        },
      }),
    ).rejects.toBe(refusal)

    expect(tx.calls).toEqual(['lock', 'load'])
    expect(store).toEqual({ station: loaded, journal: [], wakeAt: T0 + UPGRADE_MS })
    expect(observations.map((observation) => observation.result)).toEqual(['rejected'])
  })

  it('refuses a command that moves the station in time, as a failure', async () => {
    const store: Store = { station: storageStation(), journal: [], wakeAt: null }
    const { deps, observations } = inMemoryDeps(store)

    await expect(
      settleStation(
        deps,
        { calls: [] },
        {
          stationId: 'station-1',
          effectiveAt: T0 + 1_000,
          trigger: 'command',
          command: (state, at) => ({ ...state, lastSimulatedAt: at + 1 }),
        },
      ),
    ).rejects.toThrow('a station command moved lastSimulatedAt')
    expect(observations.map((observation) => observation.result)).toEqual(['failed'])
  })

  it('records a failed settle when a port throws', async () => {
    const store: Store = { station: storageStation(), journal: [], wakeAt: null }
    const { deps, observations } = inMemoryDeps(store, { failOn: 'wake' })

    await expect(
      settleStation(
        deps,
        { calls: [] },
        {
          stationId: 'station-1',
          effectiveAt: T0,
          trigger: 'event',
        },
      ),
    ).rejects.toThrow('wake failed')
    expect(observations.map((observation) => observation.result)).toEqual(['failed'])
  })

  describe('factory jobs', () => {
    const blueprint = testGameConfig.stationRules.blueprints.get('refine_metal_plates')
    if (!blueprint) {
      throw new Error('the test config has no refine_metal_plates blueprint')
    }
    const [input] = blueprint.inputs
    const [output] = blueprint.outputs
    if (!input || !output) {
      throw new Error('refine_metal_plates has no input or no output line')
    }
    const DURATION_MS = 60_000

    /**
     * A station whose refinery in slot 3 has a job running a cycle from `T0`, with an idle storage
     * in slot 1 so that the station has the capacity for the cycle's output (ADR-0007, section 8).
     */
    function refineryStation(blueprintId: string, buildingType = 'refinery'): StationState {
      return storageStation({
        buildings: [
          {
            id: 'b-storage',
            buildingType: 'storage',
            slotIndex: 1,
            level: 1,
            upgrade: null,
            job: null,
          },
          {
            id: 'b-refinery',
            buildingType,
            slotIndex: 3,
            level: 1,
            upgrade: null,
            job: {
              status: 'running',
              blueprintId,
              targetCycles: null,
              cyclesCompleted: 0,
              outputRemainders: new Map(),
              cycle: { startedAt: T0, durationMs: DURATION_MS, outputPermille: 1000 },
            },
          },
        ],
        inventory: new Map(),
      })
    }

    it('simulates a stored job: its cycle ends and the next one is blocked', async () => {
      const store: Store = { station: refineryStation(blueprint.id), journal: [], wakeAt: null }
      const { deps } = inMemoryDeps(store)

      const settled = await settleStation(
        deps,
        { calls: [] },
        { stationId: 'station-1', effectiveAt: T0 + DURATION_MS, trigger: 'read' },
      )

      expect(settled?.state.inventory.get(output.resourceKey)).toBe(output.amount)
      expect(settled?.state.buildings[1]?.job).toEqual({
        status: 'blocked',
        blockedReason: 'missing_inputs',
        blueprintId: blueprint.id,
        targetCycles: null,
        cyclesCompleted: 1,
        outputRemainders: new Map(),
      })
    })

    it('runs the start pass after a command, so a job it placed is saved running', async () => {
      const store: Store = {
        station: refineryStation(blueprint.id),
        journal: [],
        wakeAt: null,
      }
      const { deps } = inMemoryDeps(store)
      const placePending: StationCommand = (state) => ({
        ...state,
        inventory: new Map([[input.resourceKey, toQuantity(input.amount)]]),
        buildings: state.buildings.map((building) =>
          building.id === 'b-refinery'
            ? {
                ...building,
                job: {
                  status: 'pending',
                  blueprintId: blueprint.id,
                  targetCycles: 1,
                  cyclesCompleted: 0,
                  outputRemainders: new Map(),
                },
              }
            : building,
        ),
      })

      const settled = await settleStation(
        deps,
        { calls: [] },
        {
          stationId: 'station-1',
          effectiveAt: T0 + 1_000,
          trigger: 'command',
          command: placePending,
        },
      )

      expect(settled?.state.buildings[1]?.job).toMatchObject({
        status: 'running',
        targetCycles: 1,
        cycle: { startedAt: T0 + 1_000, durationMs: DURATION_MS },
      })
      expect(settled?.state.inventory.get(input.resourceKey)).toBe(0)
      expect(store.station).toBe(settled?.state)
      expect(settled?.nextChangeAt).toBe(T0 + 1_000 + DURATION_MS)
    })

    it('starts a blocked job that units added outside the aggregate let start (startPassOnly)', async () => {
      const store: Store = { station: refineryStation(blueprint.id), journal: [], wakeAt: null }
      const { deps } = inMemoryDeps(store)
      await settleStation(
        deps,
        { calls: [] },
        { stationId: 'station-1', effectiveAt: T0 + DURATION_MS, trigger: 'read' },
      )
      expect(store.station?.buildings[1]?.job?.status).toBe('blocked')
      // A write outside the aggregate, as the rig-returned handler makes it. The second settle
      // starts the job; the test does not tell the start pass after the command from the
      // simulation's own start pass at an overdue instant, which would start it as well.
      const blocked = store.station as StationState
      store.station = {
        ...blocked,
        inventory: new Map([...blocked.inventory, [input.resourceKey, toQuantity(input.amount)]]),
      }

      const settled = await settleStation(
        deps,
        { calls: [] },
        {
          stationId: 'station-1',
          effectiveAt: T0 + DURATION_MS,
          trigger: 'event',
          command: startPassOnly,
        },
      )

      expect(settled?.state.buildings[1]?.job).toMatchObject({
        status: 'running',
        cyclesCompleted: 1,
        cycle: { startedAt: T0 + DURATION_MS },
      })
      expect(settled?.nextChangeAt).toBe(T0 + 2 * DURATION_MS)
    })

    it.each([
      ['a blueprint that the config no longer has', 'retired_blueprint', 'refinery'],
      ['a blueprint that runs in another building type', blueprint.id, 'assembler'],
    ])(
      'removes a job of %s before it simulates, and saves against the state as loaded',
      async (_name, blueprintId, buildingType) => {
        const loaded = refineryStation(blueprintId, buildingType)
        const store: Store = { station: loaded, journal: [], wakeAt: null }
        const { deps } = inMemoryDeps(store)
        const tx: FakeTx = { calls: [] }

        const settled = await settleStation(deps, tx, {
          stationId: 'station-1',
          effectiveAt: T0 + DURATION_MS,
          trigger: 'read',
        })

        // The in-memory `save` checks that it received the state as loaded, so the repository
        // sees the job go and deletes its row.
        expect(tx.calls).toEqual(['lock', 'load', 'save', 'journal', 'wake'])
        expect(settled?.state.buildings[1]?.job).toBeNull()
        expect(settled?.state.inventory).toEqual(new Map())
        expect(store.station).toBe(settled?.state)
      },
    )
  })

  it('returns null for a station that does not exist', async () => {
    const store: Store = { station: null, journal: [], wakeAt: null }
    const { deps, observations } = inMemoryDeps(store)
    const tx: FakeTx = { calls: [] }

    expect(
      await settleStation(deps, tx, { stationId: 'station-1', effectiveAt: T0, trigger: 'read' }),
    ).toBeNull()
    expect(tx.calls).toEqual(['lock'])
    expect(observations.map((observation) => observation.result)).toEqual(['missing'])
  })
})

describe('settleStationOfPlayer', () => {
  it('finds the station, settles it and runs the continuation in the same transaction', async () => {
    const store: Store = { station: storageStation(), journal: [], wakeAt: null }
    const { deps, lastTx } = inMemoryDeps(store)

    const result = await settleStationOfPlayer(
      deps,
      { playerId: 'player-1', effectiveAt: T0 + 90_000, trigger: 'read' },
      (tx, settled) => {
        tx.calls.push('andThen')
        return Promise.resolve(settled.state.buildings[0]?.level)
      },
    )

    expect(result).toBe(2)
    expect(lastTx()?.calls).toEqual(['find', 'lock', 'load', 'save', 'journal', 'wake', 'andThen'])
  })

  it('rolls the settle back when the continuation throws', async () => {
    const loaded = storageStation()
    const store: Store = { station: loaded, journal: [], wakeAt: T0 + UPGRADE_MS }
    const { deps } = inMemoryDeps(store)
    const refusal = new Error('no_available_mining_rig')

    await expect(
      settleStationOfPlayer(
        deps,
        { playerId: 'player-1', effectiveAt: T0 + 90_000, trigger: 'command' },
        () => Promise.reject(refusal),
      ),
    ).rejects.toBe(refusal)
    expect(store).toEqual({ station: loaded, journal: [], wakeAt: T0 + UPGRADE_MS })
  })

  it('returns null without running the continuation for a player with no station', async () => {
    const store: Store = { station: storageStation(), journal: [], wakeAt: null }
    const { deps } = inMemoryDeps(store)
    let ran = false

    expect(
      await settleStationOfPlayer(
        deps,
        { playerId: 'player-2', effectiveAt: T0, trigger: 'read' },
        () => {
          ran = true
          return Promise.resolve()
        },
      ),
    ).toBeNull()
    expect(ran).toBe(false)
  })
})
