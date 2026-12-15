import type { StationSnapshotResponse } from '@beltwork/contracts'
import { describe, expect, it } from 'vitest'
import { stationWakeIdempotencyKey } from '../application/ports/station-wake-schedule.js'
import { pool } from '../db/client.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import { createTestClock, TEST_CLOCK_START, type TestClock } from '../test/testClock.js'
import { testGameConfig } from '../test/testGameConfig.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { buildTestServerWithServices } from '../test/testServer.js'
import type { AppServices } from '../types/api.js'
import { processDueDomainEventById, processDueDomainEventsOnce } from './domain-events.service.js'
import {
  BUILDING_UPGRADE_DURATION_MS,
  STATION_BUILDING_UPGRADE_FINALIZE_EVENT_TYPE,
} from './station.service.js'

/**
 * Acceptance tests of settling on request (roadmap item P1-07b, ADR-0003): every read and command
 * settles the station, keeps one wake row at its next change, and a rejected command leaves
 * everything as it was. The worker never runs unless a test calls the processor itself.
 */

const runDbTests = process.env.RUN_DB_TESTS === '1'
const T0 = TEST_CLOCK_START.getTime()

type Game = {
  clock: TestClock
  services: AppServices
  cookie: string
  stationId: string
  inject: (
    method: 'GET' | 'POST' | 'PATCH',
    url: string,
    payload?: Record<string, unknown>,
  ) => Promise<{ statusCode: number; json: () => unknown }>
}

/** Starts a guest session at `TEST_CLOCK_START`, on a server whose agent does not run. */
async function startGame(): Promise<Game> {
  await clearTestDatabase()
  const clock = createTestClock()
  const { app, services } = buildTestServerWithServices({
    checkReadiness: () => Promise.resolve(),
    clock,
  })
  const startNow = await app.inject({ method: 'POST', url: '/v1/session/start-now' })
  const cookie = getSessionCookiePair(startNow.headers['set-cookie'])
  const inject: Game['inject'] = (method, url, payload) =>
    app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) })
  const station = (await inject('GET', '/v1/station')).json() as StationSnapshotResponse
  return { clock, services, cookie, stationId: station.id, inject }
}

async function snapshot(game: Game): Promise<StationSnapshotResponse> {
  const response = await game.inject('GET', '/v1/station')
  expect(response.statusCode).toBe(200)
  return response.json() as StationSnapshotResponse
}

async function build(game: Game, buildingType: string, slotIndex: number): Promise<string> {
  const response = await game.inject('POST', '/v1/station/buildings', {
    building_type: buildingType,
    slot_index: slotIndex,
  })
  expect(response.statusCode).toBe(200)
  const built = (response.json() as StationSnapshotResponse).buildings.find(
    (building) => building.building_type === buildingType,
  )
  if (!built) {
    throw new Error(`no ${buildingType} after the build`)
  }
  return built.id
}

async function upgrade(game: Game, buildingId: string) {
  return game.inject('PATCH', `/v1/station/buildings/${buildingId}`, { action: 'upgrade' })
}

type WakeRow = {
  id: string
  due_at: Date
  attempts: number
  last_error: string | null
  next_attempt_at: Date | null
  failed_at: Date | null
  processed_at: Date | null
  xmin: string
}

/** Every event row of the station, by type. */
async function eventTypes(stationId: string): Promise<string[]> {
  const result = await pool.query<{ event_type: string }>(
    'select event_type from domain_events where station_id = $1 order by due_at',
    [stationId],
  )
  return result.rows.map((row) => row.event_type)
}

/** The station's wake rows; there is never more than one. */
async function wakeRows(stationId: string): Promise<WakeRow[]> {
  const result = await pool.query<WakeRow>(
    `select id, due_at, attempts, last_error, next_attempt_at, failed_at, processed_at, xmin::text
     from domain_events where station_id = $1 and event_type = 'station.wake.v1'`,
    [stationId],
  )
  return result.rows
}

async function journal(stationId: string) {
  const result = await pool.query<{ event_type: string; description: string; occurred_at: Date }>(
    `select event_type, description, occurred_at from player_journal_entries
     where station_id = $1 order by occurred_at, id`,
    [stationId],
  )
  return result.rows
}

async function lastSimulatedAt(stationId: string): Promise<Date | undefined> {
  const result = await pool.query<{ last_simulated_at: Date }>(
    'select last_simulated_at from stations where id = $1',
    [stationId],
  )
  return result.rows[0]?.last_simulated_at
}

/** The stored rows of the station aggregate, with their `xmin`, to show that nothing was written. */
async function aggregateRows(stationId: string) {
  const result = await pool.query<{ kind: string; key: string; xmin: string; value: string }>(
    `select 'station' as kind, id::text as key, xmin::text, last_simulated_at::text as value
       from stations where id = $1
     union all
     select 'building', id::text, xmin::text,
            level || ':' || status || ':' || coalesce(upgrade_started_at::text, '') || ':' || coalesce(finish_at::text, '')
       from station_buildings where station_id = $1
     union all
     select 'inventory', resource_key, xmin::text, amount::text
       from station_inventory where station_id = $1
     order by 1, 2`,
    [stationId],
  )
  return result.rows
}

describe('settle on request', () => {
  it.runIf(runDbTests)(
    'completes an upgrade on the first read after its finish, with the worker stopped, and dates the journal entry at the finish',
    async () => {
      const game = await startGame()
      const storageId = await build(game, 'storage', 1)
      expect((await upgrade(game, storageId)).statusCode).toBe(200)
      const finishAt = new Date(T0 + BUILDING_UPGRADE_DURATION_MS)

      game.clock.set(new Date(T0 + 10 * 60_000))
      const station = await snapshot(game)

      expect(station.buildings).toEqual([
        expect.objectContaining({
          id: storageId,
          level: 2,
          status: 'idle',
          upgrade_finish_at: null,
        }),
      ])
      expect(await journal(game.stationId)).toEqual([
        {
          event_type: 'station.building.upgrade.finalize.v1',
          description: 'Storage upgraded to level 2!',
          occurred_at: finishAt,
        },
      ])
      expect(await lastSimulatedAt(game.stationId)).toEqual(game.clock.now())
      expect(await eventTypes(game.stationId)).toEqual([])

      // A second read changes nothing.
      await snapshot(game)
      expect(await journal(game.stationId)).toHaveLength(1)
    },
  )

  it.runIf(runDbTests)(
    'keeps one wake row per station, moves it with the next change and deletes it when there is none',
    async () => {
      const game = await startGame()
      expect(await wakeRows(game.stationId)).toEqual([])

      const storageId = await build(game, 'storage', 1)
      const refineryId = await build(game, 'refinery', 2)
      expect(await eventTypes(game.stationId)).toEqual([])

      await upgrade(game, storageId)
      expect((await wakeRows(game.stationId)).map((row) => row.due_at)).toEqual([
        new Date(T0 + BUILDING_UPGRADE_DURATION_MS),
      ])

      // A later upgrade finishes later: the wake stays at the first finish.
      game.clock.advance(30_000)
      await upgrade(game, refineryId)
      await build(game, 'assembler', 3)
      expect((await wakeRows(game.stationId)).map((row) => row.due_at)).toEqual([
        new Date(T0 + BUILDING_UPGRADE_DURATION_MS),
      ])

      // The first upgrade completes on a read: the wake moves to the second finish.
      game.clock.set(new Date(T0 + BUILDING_UPGRADE_DURATION_MS + 1_000))
      await snapshot(game)
      expect((await wakeRows(game.stationId)).map((row) => row.due_at)).toEqual([
        new Date(T0 + 30_000 + BUILDING_UPGRADE_DURATION_MS),
      ])

      // The second completes: no next change, no wake row.
      game.clock.set(new Date(T0 + 30_000 + BUILDING_UPGRADE_DURATION_MS))
      await snapshot(game)
      expect(await eventTypes(game.stationId)).toEqual([])
      expect((await journal(game.stationId)).map((entry) => entry.occurred_at)).toEqual([
        new Date(T0 + BUILDING_UPGRADE_DURATION_MS),
        new Date(T0 + 30_000 + BUILDING_UPGRADE_DURATION_MS),
      ])
    },
  )

  it.runIf(runDbTests)('processes the wake row at its due time and moves it on', async () => {
    const game = await startGame()
    const storageId = await build(game, 'storage', 1)
    const refineryId = await build(game, 'refinery', 2)
    await upgrade(game, storageId)
    game.clock.advance(20_000)
    await upgrade(game, refineryId)
    const [wake] = await wakeRows(game.stationId)
    if (!wake) {
      throw new Error('expected a wake row')
    }

    // The worker reaches the wake five minutes late: the entry is still dated at the finish.
    game.clock.set(new Date(T0 + BUILDING_UPGRADE_DURATION_MS + 5 * 60_000))
    expect(await processDueDomainEventById(game.services, wake.id)).toBe('processed')

    expect(await lastSimulatedAt(game.stationId)).toEqual(
      new Date(T0 + BUILDING_UPGRADE_DURATION_MS),
    )
    expect(await journal(game.stationId)).toEqual([
      expect.objectContaining({ occurred_at: new Date(T0 + BUILDING_UPGRADE_DURATION_MS) }),
    ])
    // The same row, moved to the refinery's finish.
    expect(await wakeRows(game.stationId)).toEqual([
      expect.objectContaining({
        id: wake.id,
        due_at: new Date(T0 + 20_000 + BUILDING_UPGRADE_DURATION_MS),
      }),
    ])

    await processDueDomainEventsOnce(game.services)
    expect(await wakeRows(game.stationId)).toEqual([])
    expect(await journal(game.stationId)).toHaveLength(2)
  })

  it.runIf(runDbTests)(
    'makes a parked wake row pending again on the next settle, and does not rewrite a pending one',
    async () => {
      const game = await startGame()
      const storageId = await build(game, 'storage', 1)
      await upgrade(game, storageId)
      const dueAt = new Date(T0 + BUILDING_UPGRADE_DURATION_MS)

      const [pending] = await wakeRows(game.stationId)
      game.clock.advance(1_000)
      await snapshot(game)
      expect(await wakeRows(game.stationId)).toEqual([pending])

      await pool.query(
        `update domain_events
         set attempts = 5, last_error = 'boom', next_attempt_at = null, failed_at = $2
         where idempotency_key = $1`,
        [stationWakeIdempotencyKey(game.stationId), new Date(T0 + 500)],
      )
      await snapshot(game)

      expect(await wakeRows(game.stationId)).toEqual([
        {
          id: pending?.id,
          due_at: dueAt,
          attempts: 0,
          last_error: null,
          next_attempt_at: null,
          failed_at: null,
          processed_at: null,
          xmin: expect.any(String) as string,
        },
      ])
    },
  )

  it.runIf(runDbTests)(
    'settles the station on a wallet read, then answers the balances read under its lock',
    async () => {
      const game = await startGame()
      const storageId = await build(game, 'storage', 1)
      await upgrade(game, storageId)
      const finishAt = new Date(T0 + BUILDING_UPGRADE_DURATION_MS)

      game.clock.set(new Date(T0 + 10 * 60_000))
      const response = await game.inject('GET', '/v1/wallet')

      expect(response.statusCode).toBe(200)
      expect(response.json()).toEqual({
        balance_credits: game.services.catalog.config.newStation.starting_credits,
        in_transit_credits: 0,
      })
      // The upgrade that finished before the read is complete, without any station read.
      expect(await lastSimulatedAt(game.stationId)).toEqual(game.clock.now())
      expect(await journal(game.stationId)).toEqual([
        expect.objectContaining({ occurred_at: finishAt }),
      ])
      expect(await eventTypes(game.stationId)).toEqual([])
      // `startGame` made the first read; the wallet read is the second.
      expect(
        game.services.metrics.stationSettleDuration.count({ trigger: 'read', result: 'settled' }),
      ).toBe(2)
    },
  )

  it.runIf(runDbTests)(
    'leaves the station, the journal and the wake row unchanged when a command is rejected',
    async () => {
      const game = await startGame()
      const storageId = await build(game, 'storage', 1)
      await upgrade(game, storageId)

      // The upgrade has finished but no settle has seen it yet.
      game.clock.set(new Date(T0 + 2 * BUILDING_UPGRADE_DURATION_MS))
      const aggregateBefore = await aggregateRows(game.stationId)
      const wakeBefore = await wakeRows(game.stationId)

      const rejected = [
        await upgrade(game, '00000000-0000-4000-8000-000000000000'),
        await game.inject('POST', '/v1/station/buildings', {
          building_type: 'refinery',
          slot_index: 1,
        }),
        // No mining docks, so no rig: refused after the settle, in the same transaction.
        await game.inject('POST', '/v1/mining/operations', {
          asteroid_id: '00000000-0000-4000-8000-000000000000',
        }),
      ]

      expect(rejected.map((response) => [response.statusCode, response.json()])).toEqual([
        [404, { error: 'building_not_found' }],
        [409, { error: 'slot_occupied' }],
        [409, { error: 'no_available_mining_rig' }],
      ])
      expect(await aggregateRows(game.stationId)).toEqual(aggregateBefore)
      expect(await wakeRows(game.stationId)).toEqual(wakeBefore)
      expect(await journal(game.stationId)).toEqual([])
    },
  )

  it.runIf(runDbTests)(
    'starts a new upgrade at once when the running one finished before the command',
    async () => {
      const game = await startGame()
      const storageId = await build(game, 'storage', 1)
      await upgrade(game, storageId)

      game.clock.set(new Date(T0 + 2 * BUILDING_UPGRADE_DURATION_MS))
      const response = await upgrade(game, storageId)

      expect(response.statusCode).toBe(200)
      expect((response.json() as StationSnapshotResponse).buildings).toEqual([
        expect.objectContaining({
          level: 2,
          status: 'upgrading',
          upgrade_finish_at: new Date(T0 + 3 * BUILDING_UPGRADE_DURATION_MS).toISOString(),
        }),
      ])
      expect(await journal(game.stationId)).toHaveLength(1)
      expect((await wakeRows(game.stationId)).map((row) => row.due_at)).toEqual([
        new Date(T0 + 3 * BUILDING_UPGRADE_DURATION_MS),
      ])
    },
  )

  it.runIf(runDbTests)('still handles a queued finalize event of the old type, once', async () => {
    const game = await startGame()
    const storageId = await build(game, 'storage', 1)
    const upgradeStartedAt = new Date(T0)
    const finishAt = new Date(T0 + BUILDING_UPGRADE_DURATION_MS)
    // The rows the upgrade command wrote before the settle sequence existed.
    await pool.query(
      `update station_buildings set status = 'upgrading', upgrade_started_at = $2, finish_at = $3
       where id = $1`,
      [storageId, upgradeStartedAt, finishAt],
    )
    const inserted = await pool.query<{ id: string }>(
      `insert into domain_events (scope_type, scope_id, station_id, event_type, payload_json, idempotency_key, due_at)
         values ('station', $1, $1, $2, $3::jsonb, $4, $5) returning id`,
      [
        game.stationId,
        STATION_BUILDING_UPGRADE_FINALIZE_EVENT_TYPE,
        JSON.stringify({
          building_id: storageId,
          upgrade_started_at: upgradeStartedAt.toISOString(),
        }),
        `station_building_upgrade:${storageId}:${upgradeStartedAt.toISOString()}`,
        finishAt,
      ],
    )
    const eventId = inserted.rows[0]?.id ?? ''

    game.clock.set(new Date(finishAt.getTime() + 1_000))
    expect(await processDueDomainEventById(game.services, eventId)).toBe('processed')

    expect((await snapshot(game)).buildings).toEqual([
      expect.objectContaining({ id: storageId, level: 2, status: 'idle' }),
    ])
    expect(await journal(game.stationId)).toEqual([
      {
        event_type: 'station.building.upgrade.finalize.v1',
        description: 'Storage upgraded to level 2!',
        occurred_at: finishAt,
      },
    ])
    expect(await eventTypes(game.stationId)).toEqual([])
  })

  it.runIf(runDbTests)(
    'handles a queued finalize event whose upgrade a read already completed without a second entry',
    async () => {
      const game = await startGame()
      const storageId = await build(game, 'storage', 1)
      const finishAt = new Date(T0 + BUILDING_UPGRADE_DURATION_MS)
      await pool.query(
        `update station_buildings set status = 'upgrading', upgrade_started_at = $2, finish_at = $3
         where id = $1`,
        [storageId, new Date(T0), finishAt],
      )
      const inserted = await pool.query<{ id: string }>(
        `insert into domain_events (scope_type, scope_id, station_id, event_type, payload_json, idempotency_key, due_at)
         values ('station', $1, $1, $2, $3::jsonb, 'old-finalize', $4) returning id`,
        [
          game.stationId,
          STATION_BUILDING_UPGRADE_FINALIZE_EVENT_TYPE,
          JSON.stringify({
            building_id: storageId,
            upgrade_started_at: new Date(T0).toISOString(),
          }),
          finishAt,
        ],
      )

      game.clock.set(new Date(finishAt.getTime() + 1_000))
      await snapshot(game)
      expect(await processDueDomainEventById(game.services, inserted.rows[0]?.id ?? '')).toBe(
        'processed',
      )

      expect(await journal(game.stationId)).toHaveLength(1)
      expect(await eventTypes(game.stationId)).toEqual([])
    },
  )

  it.runIf(runDbTests)('records the duration of every settle by trigger and result', async () => {
    const game = await startGame()
    const storageId = await build(game, 'storage', 1)
    await upgrade(game, storageId)
    await upgrade(game, storageId)
    game.clock.advance(BUILDING_UPGRADE_DURATION_MS)
    await processDueDomainEventsOnce(game.services)

    const histogram = game.services.metrics.stationSettleDuration
    // The first read is the one `startGame` makes.
    expect(histogram.count({ trigger: 'read', result: 'settled' })).toBe(1)
    expect(histogram.count({ trigger: 'command', result: 'settled' })).toBe(2)
    expect(histogram.count({ trigger: 'command', result: 'rejected' })).toBe(1)
    expect(histogram.count({ trigger: 'event', result: 'settled' })).toBe(1)
    expect(await game.services.metrics.registry.render()).toContain(
      'beltwork_station_settle_duration_seconds_count{trigger="command",result="rejected"} 1\n',
    )
  })
  describe('stored factory jobs (roadmap item P3-03)', () => {
    /** Stores a running job of `blueprintKey` in the building, with its cycle started at `T0`. */
    async function storeRunningJob(
      game: Game,
      buildingId: string,
      blueprintKey: string,
      durationMs: number,
    ): Promise<void> {
      await pool.query(
        `insert into factory_jobs (station_id, factory_building_id, blueprint_key, status,
           cycle_started_at, cycle_duration_ms, cycle_output_permille)
         values ($1, $2, $3, 'running', $4, $5, 1000)`,
        [game.stationId, buildingId, blueprintKey, new Date(T0), durationMs],
      )
    }

    async function jobRow(buildingId: string) {
      const result = await pool.query<{
        status: string
        blocked_reason: string | null
        cycles_completed: number
      }>(
        `select status::text as status, blocked_reason::text as blocked_reason, cycles_completed
         from factory_jobs where factory_building_id = $1`,
        [buildingId],
      )
      return result.rows[0]
    }

    it.runIf(runDbTests)(
      'settles a stored job: its cycle ends, adds its outputs and the job is stored blocked',
      async () => {
        const game = await startGame()
        const blueprint = testGameConfig.stationRules.blueprints.get('refine_metal_plates')
        const output = blueprint?.outputs[0]
        if (!blueprint || !output) {
          throw new Error('the test config has no refine_metal_plates blueprint with an output')
        }
        // Storage gives the station the capacity for the output (ADR-0007, section 8), so the
        // next cycle is blocked on its inputs only.
        await build(game, 'storage', 1)
        const refineryId = await build(game, 'refinery', 2)
        // No input is left for a second cycle.
        await pool.query(
          `delete from station_inventory where station_id = $1 and resource_key = any($2)`,
          [game.stationId, blueprint.inputs.map((line) => line.resourceKey)],
        )
        await storeRunningJob(game, refineryId, blueprint.id, 60_000)
        const amountOf = (station: StationSnapshotResponse) =>
          station.inventory.find((line) => line.resource_key === output.resourceKey)?.amount ?? 0
        const before = amountOf(await snapshot(game))

        game.clock.set(new Date(T0 + 60_000))
        const station = await snapshot(game)

        expect(amountOf(station)).toBe(before + output.amount)
        expect(await jobRow(refineryId)).toEqual({
          status: 'blocked',
          blocked_reason: 'missing_inputs',
          cycles_completed: 1,
        })
      },
    )

    it.runIf(runDbTests)(
      'deletes the stored job of a blueprint that the config no longer has on the next settle',
      async () => {
        const game = await startGame()
        const refineryId = await build(game, 'refinery', 2)
        await storeRunningJob(game, refineryId, 'retired_blueprint', 60_000)

        game.clock.advance(1_000)
        await snapshot(game)

        expect(await jobRow(refineryId)).toBeUndefined()
      },
    )
  })
})
