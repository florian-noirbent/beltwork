import type {
  JournalEvent,
  JournalEventsResponse,
  ObjectivesResponse,
  StationSnapshotResponse,
} from '@beltwork/contracts'
import { simulateStation, type StationState } from '@beltwork/domain'
import { and, eq } from 'drizzle-orm'
import type { FastifyInstance, LightMyRequestResponse } from 'fastify'
import { describe, expect, it } from 'vitest'
import { db, pool } from '../db/client.js'
import {
  asteroid,
  domainEvents,
  factoryJobs,
  stationBuildings,
  stationInventory,
} from '../db/schema.js'
import { processDueDomainEventsOnce } from '../services/domain-events.service.js'
import { STATION_WAKE_EVENT_TYPE } from '../application/ports/station-wake-schedule.js'
import type { AppServices } from '../types/api.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import { recordScan } from '../test/miningFixtures.js'
import { buildReactor, buildStorage, insertBuilding } from '../test/stationFixtures.js'
import { createTestClock, TEST_CLOCK_START, type TestClock } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { testGameConfig } from '../test/testGameConfig.js'
import { buildTestServerWithServices } from '../test/testServer.js'

/** Every station here has storage, so its starting kit is within capacity (ADR-0007, section 8). */

const runDbTests = process.env.RUN_DB_TESTS === '1'

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
const START_MS = TEST_CLOCK_START.getTime()
const REFINERY_SLOT = 3
const ASSEMBLER_SLOT = 4
/**
 * At refinery level 1. The stations have no reactor and no radiators, so they run at the efficiency
 * floor of 0.25 (ADR-0007, section 7): four times the blueprint's 120 seconds.
 */
const METAL_PLATING_MS = 4 * 120_000
const unknownUuid = '00000000-0000-4000-8000-0000000000ff'

type Pilot = { cookie: string; stationId: string }

type TestApp = { app: FastifyInstance; services: AppServices; clock: TestClock }

function buildApp(): TestApp {
  const clock = createTestClock()
  const { app, services } = buildTestServerWithServices({ checkReadiness: async () => {}, clock })
  return { app, services, clock }
}

async function startPilot(app: FastifyInstance): Promise<Pilot> {
  const started = await app.inject({ method: 'POST', url: '/v1/session/start-now' })
  const cookie = getSessionCookiePair(started.headers['set-cookie'])
  const station = await app.inject({ method: 'GET', url: '/v1/station', headers: { cookie } })
  return { cookie, stationId: station.json<StationSnapshotResponse>().id }
}

/** At level 1, without the build command, which charges a cost and takes time. */
async function place(pilot: Pilot, buildingType: string, slotIndex: number): Promise<string> {
  return insertBuilding(pilot.stationId, buildingType, slotIndex)
}

async function refineryPilot(app: FastifyInstance): Promise<Pilot & { refineryId: string }> {
  const pilot = await startPilot(app)
  await buildStorage(app, pilot.cookie)
  return { ...pilot, refineryId: await place(pilot, 'refinery', REFINERY_SLOT) }
}

function startProduction(
  app: FastifyInstance,
  pilot: Pilot,
  buildingId: string,
  payload: Record<string, unknown>,
  idempotencyKey?: string,
): Promise<LightMyRequestResponse> {
  return app.inject({
    method: 'PUT',
    url: `/v1/station/buildings/${buildingId}/production`,
    headers: {
      cookie: pilot.cookie,
      ...(idempotencyKey === undefined ? {} : { 'idempotency-key': idempotencyKey }),
    },
    payload,
  })
}

function stopProduction(
  app: FastifyInstance,
  pilot: Pilot,
  buildingId: string,
): Promise<LightMyRequestResponse> {
  return app.inject({
    method: 'DELETE',
    url: `/v1/station/buildings/${buildingId}/production`,
    headers: { cookie: pilot.cookie },
  })
}

async function readStation(app: FastifyInstance, pilot: Pilot): Promise<StationSnapshotResponse> {
  const response = await app.inject({
    method: 'GET',
    url: '/v1/station',
    headers: { cookie: pilot.cookie },
  })
  expect(response.statusCode).toBe(200)
  return response.json<StationSnapshotResponse>()
}

function amountOf(snapshot: StationSnapshotResponse, resourceKey: string): number | undefined {
  return snapshot.inventory.find((line) => line.resource_key === resourceKey)?.amount
}

function jobOf(snapshot: StationSnapshotResponse, buildingId: string) {
  return snapshot.buildings.find((building) => building.id === buildingId)?.factory_job
}

/** Adds the row when there is none. */
async function setAmount(pilot: Pilot, resourceKey: string, amount: number): Promise<void> {
  await db
    .insert(stationInventory)
    .values({ stationId: pilot.stationId, resourceKey, amount })
    .onConflictDoUpdate({
      target: [stationInventory.stationId, stationInventory.resourceKey],
      set: { amount },
    })
}

function loadStation(services: AppServices, stationId: string): Promise<StationState | null> {
  return services.db.transaction((tx) => services.stationRepository.load(tx, stationId))
}

/**
 * A refinery that runs Polymer Forming on carbon for 125 cycles (about 17 hours at the floor of the
 * station factor), feeding an assembler batch of 60 coolant packs.
 */
async function startChain(
  app: FastifyInstance,
): Promise<{ pilot: Pilot & { refineryId: string }; assemblerId: string }> {
  const pilot = await refineryPilot(app)
  const assemblerId = await place(pilot, 'assembler', ASSEMBLER_SLOT)
  // Level 5 has the room for a day of inputs.
  await db
    .update(stationBuildings)
    .set({ level: 5 })
    .where(
      and(
        eq(stationBuildings.stationId, pilot.stationId),
        eq(stationBuildings.buildingType, 'storage'),
      ),
    )
  await setAmount(pilot, 'carbon_materials', 1_250)
  await setAmount(pilot, 'water', 1_000)
  await startProduction(app, pilot, pilot.refineryId, {
    blueprint_id: 'refine_polymer_parts',
    mode: 'continuous',
  })
  await startProduction(app, pilot, assemblerId, {
    blueprint_id: 'assemble_emergency_coolant_pack',
    mode: 'batch',
    batch_count: 60,
  })
  return { pilot, assemblerId }
}

async function readJournal(
  app: FastifyInstance,
  pilot: Pilot,
  eventTypes?: string,
): Promise<JournalEvent[]> {
  const response = await app.inject({
    method: 'GET',
    url: '/v1/journal/events',
    query: eventTypes === undefined ? {} : { event_type: eventTypes },
    headers: { cookie: pilot.cookie },
  })
  expect(response.statusCode).toBe(200)
  return response.json<JournalEventsResponse>().events
}

describe('production routes', () => {
  it.runIf(runDbTests)(
    'starts a continuous job that runs at once, and shows its cycle in the snapshot',
    async () => {
      await clearTestDatabase()
      const { app } = buildApp()
      const pilot = await refineryPilot(app)

      const response = await startProduction(app, pilot, pilot.refineryId, {
        blueprint_id: 'refine_metal_plates',
        mode: 'continuous',
      })

      expect(response.statusCode, response.body).toBe(200)
      const snapshot = response.json<StationSnapshotResponse>()
      // Level 1 at the floor (METAL_PLATING_MS). On a tie of the power and heat factors, the reason
      // is low_power (ADR-0007, section 7).
      expect(jobOf(snapshot, pilot.refineryId)).toEqual({
        blueprint_id: 'refine_metal_plates',
        status: 'running',
        blocked_reason: null,
        target_cycles: null,
        cycles_completed: 0,
        cycle_started_at: TEST_CLOCK_START.toISOString(),
        cycle_finish_at: new Date(START_MS + METAL_PLATING_MS).toISOString(),
        slowdown_reason: 'low_power',
      })
      expect(amountOf(snapshot, 'metals')).toBe(40)
      expect(await readStation(app, pilot)).toEqual(snapshot)
    },
  )

  it.runIf(runDbTests)(
    'starts a batch without its inputs as blocked, and never refuses it for them',
    async () => {
      await clearTestDatabase()
      const { app } = buildApp()
      const pilot = await refineryPilot(app)
      await setAmount(pilot, 'conductors', 0)

      const response = await startProduction(app, pilot, pilot.refineryId, {
        blueprint_id: 'refine_wire_spools',
        mode: 'batch',
        batch_count: 3,
      })

      expect(response.statusCode, response.body).toBe(200)
      expect(jobOf(response.json<StationSnapshotResponse>(), pilot.refineryId)).toEqual({
        blueprint_id: 'refine_wire_spools',
        status: 'blocked',
        blocked_reason: 'missing_inputs',
        target_cycles: 3,
        cycles_completed: 0,
        cycle_started_at: null,
        cycle_finish_at: null,
        // A blocked job names the reason of the factor its next cycle will start at.
        slowdown_reason: 'low_power',
      })
    },
  )

  it.runIf(runDbTests)(
    'refuses to start a job while another one runs, and starts it once that one is stopped',
    async () => {
      await clearTestDatabase()
      const { app, clock } = buildApp()
      const pilot = await refineryPilot(app)
      await startProduction(app, pilot, pilot.refineryId, {
        blueprint_id: 'refine_metal_plates',
        mode: 'continuous',
      })
      clock.advance(30_000)
      const before = await readStation(app, pilot)
      const startPolymer = () =>
        startProduction(app, pilot, pilot.refineryId, {
          blueprint_id: 'refine_polymer_parts',
          mode: 'batch',
          batch_count: 1,
        })

      const refused = await startPolymer()
      expect(refused.statusCode).toBe(409)
      expect(refused.json()).toEqual({ error: 'factory_job_active' })
      expect(await readStation(app, pilot)).toEqual(before)

      await stopProduction(app, pilot, pilot.refineryId)
      const response = await startPolymer()

      expect(response.statusCode, response.body).toBe(200)
      const snapshot = response.json<StationSnapshotResponse>()
      expect(jobOf(snapshot, pilot.refineryId)).toMatchObject({
        blueprint_id: 'refine_polymer_parts',
        status: 'running',
        target_cycles: 1,
        cycle_started_at: new Date(START_MS + 30_000).toISOString(),
      })
      expect(amountOf(snapshot, 'metals')).toBe(50)
      expect(amountOf(snapshot, 'carbon_materials')).toBe(5)
      expect(amountOf(snapshot, 'metal_plates') ?? 0).toBe(0)
      const rows = await db
        .select({ id: factoryJobs.id })
        .from(factoryJobs)
        .where(eq(factoryJobs.stationId, pilot.stationId))
      expect(rows).toHaveLength(1)
    },
  )

  it.runIf(runDbTests)(
    'stops a running job: its inputs come back, its outputs are not produced, its row goes',
    async () => {
      await clearTestDatabase()
      const { app, clock } = buildApp()
      const pilot = await refineryPilot(app)
      await startProduction(app, pilot, pilot.refineryId, {
        blueprint_id: 'refine_metal_plates',
        mode: 'continuous',
      })
      clock.advance(1.5 * METAL_PLATING_MS)

      const response = await stopProduction(app, pilot, pilot.refineryId)

      expect(response.statusCode, response.body).toBe(200)
      const snapshot = response.json<StationSnapshotResponse>()
      expect(jobOf(snapshot, pilot.refineryId)).toBeNull()
      // One cycle completed (10 metals into 6 plates); the second one was running and is undone.
      expect(amountOf(snapshot, 'metals')).toBe(40)
      expect(amountOf(snapshot, 'metal_plates')).toBe(6)
      const rows = await db
        .select({ id: factoryJobs.id })
        .from(factoryJobs)
        .where(eq(factoryJobs.stationId, pilot.stationId))
      expect(rows).toEqual([])

      const again = await stopProduction(app, pilot, pilot.refineryId)
      expect(again.statusCode).toBe(404)
      expect(again.json()).toEqual({ error: 'factory_job_not_found' })
    },
  )

  it.runIf(runDbTests)(
    'completes the refining objective with a continuous job, also once the job and its plates are gone',
    async () => {
      await clearTestDatabase()
      const { app, clock } = buildApp()
      const pilot = await refineryPilot(app)
      const refinedAt = async () => {
        const response = await app.inject({
          method: 'GET',
          url: '/v1/objectives',
          headers: { cookie: pilot.cookie },
        })
        return response
          .json<ObjectivesResponse>()
          .objectives.find((objective) => objective.id === 'refine_plates')?.completed_at
      }
      await startProduction(app, pilot, pilot.refineryId, {
        blueprint_id: 'refine_metal_plates',
        mode: 'continuous',
      })
      expect(await refinedAt()).toBeNull()

      clock.advance(1.5 * METAL_PLATING_MS)
      await stopProduction(app, pilot, pilot.refineryId)
      const discarded = await app.inject({
        method: 'POST',
        url: '/v1/station/inventory/discard',
        headers: { cookie: pilot.cookie },
        payload: { resource_key: 'metal_plates', amount: 6 },
      })

      expect(discarded.statusCode, discarded.body).toBe(200)
      expect(await refinedAt()).toBe(new Date(START_MS + METAL_PLATING_MS).toISOString())
    },
  )

  it.runIf(runDbTests)('clears a completed batch', async () => {
    await clearTestDatabase()
    const { app, clock } = buildApp()
    const pilot = await refineryPilot(app)
    await startProduction(app, pilot, pilot.refineryId, {
      blueprint_id: 'refine_metal_plates',
      mode: 'batch',
      batch_count: 2,
    })
    clock.advance(2 * METAL_PLATING_MS)
    expect(jobOf(await readStation(app, pilot), pilot.refineryId)?.status).toBe('completed')

    const response = await stopProduction(app, pilot, pilot.refineryId)

    expect(response.statusCode, response.body).toBe(200)
    const snapshot = response.json<StationSnapshotResponse>()
    expect(jobOf(snapshot, pilot.refineryId)).toBeNull()
    expect(amountOf(snapshot, 'metals')).toBe(30)
    expect(amountOf(snapshot, 'metal_plates')).toBe(12)
  })

  it.runIf(runDbTests)(
    'gives the inputs of a stopped cycle to a blocked job in the same command',
    async () => {
      await clearTestDatabase()
      const { app, clock } = buildApp()
      const pilot = await refineryPilot(app)
      const assemblerId = await place(pilot, 'assembler', ASSEMBLER_SLOT)
      // Only enough water for one of the two jobs: the refinery's cycle takes 14 and the
      // assembler's 8. The refinery is at level 2 for coolant cells.
      await setAmount(pilot, 'water', 14)
      await setAmount(pilot, 'polymer_parts', 6)
      await pool.query('update station_buildings set level = 2 where id = $1', [pilot.refineryId])
      clock.advance(60_000)
      await startProduction(app, pilot, pilot.refineryId, {
        blueprint_id: 'refine_coolant_cells',
        mode: 'continuous',
      })
      const blocked = await startProduction(app, pilot, assemblerId, {
        blueprint_id: 'assemble_emergency_coolant_pack',
        mode: 'continuous',
      })
      expect(jobOf(blocked.json<StationSnapshotResponse>(), assemblerId)?.status).toBe('blocked')
      clock.advance(1_000)

      const response = await stopProduction(app, pilot, pilot.refineryId)

      expect(response.statusCode, response.body).toBe(200)
      const snapshot = response.json<StationSnapshotResponse>()
      expect(jobOf(snapshot, assemblerId)).toMatchObject({
        status: 'running',
        cycle_started_at: new Date(START_MS + 61_000).toISOString(),
      })
      expect(amountOf(snapshot, 'water')).toBe(6)
    },
  )

  it.runIf(runDbTests)(
    'settles a day offline to the domain result, with the worker stopped',
    async () => {
      await clearTestDatabase()
      const { app, services, clock } = buildApp()
      const { pilot, assemblerId } = await startChain(app)
      const started = await loadStation(services, pilot.stationId)
      if (!started) {
        throw new Error('no station')
      }
      const expected = simulateStation(
        started,
        started.lastSimulatedAt,
        started.lastSimulatedAt + DAY_MS,
        testGameConfig.stationRules,
      ).state

      // No event is processed: the read settles the station on its own.
      clock.advance(DAY_MS)
      const snapshot = await readStation(app, pilot)

      expect(new Map(snapshot.inventory.map((line) => [line.resource_key, line.amount]))).toEqual(
        new Map(expected.inventory),
      )
      expect(jobOf(snapshot, pilot.refineryId)).toMatchObject({
        status: 'blocked',
        blocked_reason: 'missing_inputs',
        cycles_completed: 125,
      })
      expect(jobOf(snapshot, assemblerId)).toMatchObject({
        status: 'completed',
        cycles_completed: 60,
      })
      expect(amountOf(snapshot, 'coolant_cells')).toBe(360)
      expect(amountOf(snapshot, 'polymer_parts')).toBe(125 * 7 - 60 * 3)
      expect(await loadStation(services, pilot.stationId)).toEqual({
        ...expected,
        lastSimulatedAt: START_MS + DAY_MS,
      })
    },
  )

  it.runIf(runDbTests)(
    'journals the changes of a day offline, not the cycles: a handful of entries',
    async () => {
      await clearTestDatabase()
      const { app, clock } = buildApp()
      const { pilot } = await startChain(app)

      clock.advance(DAY_MS)
      await readStation(app, pilot)
      const factoryEntries = await readJournal(
        app,
        pilot,
        'station.factory.batch.finished.v1,station.factory.blocked.v1',
      )

      // 185 cycles ran. The assembler waited for the first polymer parts, its batch finished, and
      // the refinery ran out of carbon; newest first.
      expect(
        factoryEntries.map(({ event_type, importance, description }) => ({
          event_type,
          importance,
          description,
        })),
      ).toEqual([
        {
          event_type: 'station.factory.blocked.v1',
          importance: 'warning',
          description: 'Refinery stopped Polymer Forming: missing inputs.',
        },
        {
          event_type: 'station.factory.batch.finished.v1',
          importance: 'important',
          description: 'Assembler finished its batch of Emergency Coolant Pack: 60 cycles.',
        },
        {
          event_type: 'station.factory.blocked.v1',
          importance: 'warning',
          description: 'Assembler stopped Emergency Coolant Pack: missing inputs.',
        },
      ])
      expect(factoryEntries.at(-1)?.occurred_at).toBe(TEST_CLOCK_START.toISOString())
      const sinceStart = (await readJournal(app, pilot)).filter(
        (entry) => Date.parse(entry.occurred_at) > START_MS,
      )
      // The first cycle of each factory, the batch and the block of the refinery.
      expect(sinceStart).toHaveLength(4)
    },
  )

  it.runIf(runDbTests)(
    'sends the end of the first cycle as the next change and as the wake, then moves the wake row to the block',
    async () => {
      await clearTestDatabase()
      const { app, clock } = buildApp()
      const pilot = await refineryPilot(app)
      const input = testGameConfig.stationRules.blueprints.get('refine_metal_plates')?.inputs[0]
      if (!input) {
        throw new Error('the test config has no refine_metal_plates blueprint with an input')
      }

      const started = await startProduction(app, pilot, pilot.refineryId, {
        blueprint_id: 'refine_metal_plates',
        mode: 'continuous',
      })
      const station = started.json<StationSnapshotResponse>()

      // The wake is due at the end of the first cycle, which the journal records, then when the
      // inputs run out and the job blocks, not at each cycle end.
      const left =
        station.inventory.find((line) => line.resource_key === input.resourceKey)?.amount ?? 0
      const cycles = 1 + Math.floor(left / input.amount)
      expect(cycles).toBeGreaterThan(1)
      expect(station.next_change_at).toBe(new Date(START_MS + METAL_PLATING_MS).toISOString())
      const readWakes = () =>
        db
          .select({ dueAt: domainEvents.dueAt })
          .from(domainEvents)
          .where(
            and(
              eq(domainEvents.stationId, pilot.stationId),
              eq(domainEvents.eventType, STATION_WAKE_EVENT_TYPE),
            ),
          )
      expect(await readWakes()).toEqual([{ dueAt: new Date(START_MS + METAL_PLATING_MS) }])
      clock.advance(METAL_PLATING_MS)
      await readStation(app, pilot)
      expect(await readWakes()).toEqual([{ dueAt: new Date(START_MS + cycles * METAL_PLATING_MS) }])
    },
  )

  it.runIf(runDbTests)(
    'runs a start once for an idempotency key, and answers the stored snapshot again',
    async () => {
      await clearTestDatabase()
      const { app, clock } = buildApp()
      const pilot = await refineryPilot(app)
      const payload = { blueprint_id: 'refine_metal_plates', mode: 'continuous' }
      const first = await startProduction(app, pilot, pilot.refineryId, payload, 'start-1')
      clock.advance(30_000)

      const repeated = await startProduction(app, pilot, pilot.refineryId, payload, 'start-1')

      expect(repeated.statusCode).toBe(200)
      expect(repeated.body).toBe(first.body)
      expect(jobOf(await readStation(app, pilot), pilot.refineryId)).toMatchObject({
        cycle_started_at: TEST_CLOCK_START.toISOString(),
      })
    },
  )

  it.runIf(runDbTests)(
    'starts a blocked job when a returning rig brings its inputs, at the return instant',
    async () => {
      await clearTestDatabase()
      const { app, services, clock } = buildApp()
      const pilot = await refineryPilot(app)
      await place(pilot, 'mining_docks', 1)
      // A station without a generator launches no rig (ADR-0007, section 10).
      await buildReactor(app, pilot.cookie, 4)
      const station = await readStation(app, pilot)
      const [target] = await db
        .insert(asteroid)
        .values({
          templateId: 'common_chondrite',
          x: station.x,
          y: station.y,
          remainingUnits: 300,
          isDepleted: false,
        })
        .returning({ id: asteroid.id })
      await recordScan(pilot.stationId, target.id)
      const launched = await app.inject({
        method: 'POST',
        url: '/v1/mining/operations',
        headers: { cookie: pilot.cookie },
        payload: { asteroid_id: target?.id },
      })
      expect(launched.statusCode, launched.body).toBe(200)
      await setAmount(pilot, 'metals', 0)
      const blocked = await startProduction(app, pilot, pilot.refineryId, {
        blueprint_id: 'refine_metal_plates',
        mode: 'continuous',
      })
      expect(jobOf(blocked.json<StationSnapshotResponse>(), pilot.refineryId)?.status).toBe(
        'blocked',
      )

      // Arrival, end of mining, return: the clock moves to each phase end in turn, so the station
      // is settled at the return instant and the job's first cycle is still running.
      let returnedAt: Date | null = null
      for (let phase = 0; phase < 3 && returnedAt === null; phase += 1) {
        const operation = await pool.query<{ phase_finish_at: Date }>(
          'select phase_finish_at from mining_operations where station_id = $1',
          [pilot.stationId],
        )
        const finishAt = operation.rows[0]?.phase_finish_at
        if (!finishAt) {
          throw new Error('the mining operation has no phase end')
        }
        clock.set(finishAt)
        await processDueDomainEventsOnce(services)
        const returned = await pool.query<{ completed_at: Date | null }>(
          'select completed_at from mining_operations where station_id = $1',
          [pilot.stationId],
        )
        returnedAt = returned.rows[0]?.completed_at ?? null
      }

      expect(returnedAt).toBeInstanceOf(Date)
      const stored = await loadStation(services, pilot.stationId)
      const job = stored?.buildings.find((building) => building.id === pilot.refineryId)?.job
      expect(job).toMatchObject({
        status: 'running',
        cycle: { startedAt: returnedAt?.getTime() },
      })
    },
  )

  describe('refusals', () => {
    it.runIf(runDbTests)('answers each refusal with its code and changes nothing', async () => {
      await clearTestDatabase()
      const { app } = buildApp()
      const pilot = await refineryPilot(app)
      const storageId = (await readStation(app, pilot)).buildings.find(
        (building) => building.building_type === 'storage',
      )?.id
      const rival = await refineryPilot(app)
      await pool.query(
        `insert into station_buildings
           (station_id, slot_index, building_type, level, status, upgrade_started_at, finish_at)
         values ($1, $2, 'assembler', 0, 'constructing', $3, $4)`,
        [
          pilot.stationId,
          ASSEMBLER_SLOT,
          TEST_CLOCK_START.toISOString(),
          new Date(START_MS + HOUR_MS).toISOString(),
        ],
      )
      const constructingId = (await readStation(app, pilot)).buildings.find(
        (building) => building.building_type === 'assembler',
      )?.id
      const before = await readStation(app, pilot)
      const continuous = (blueprintId: string) => ({
        blueprint_id: blueprintId,
        mode: 'continuous',
      })

      const cases: Array<[string, string, Record<string, unknown>, number, string]> = [
        [
          'an unknown building',
          unknownUuid,
          continuous('refine_metal_plates'),
          404,
          'building_not_found',
        ],
        [
          'an id that is not a UUID',
          'refinery',
          continuous('refine_metal_plates'),
          404,
          'building_not_found',
        ],
        [
          "another player's building",
          rival.refineryId,
          continuous('refine_metal_plates'),
          404,
          'building_not_found',
        ],
        [
          'an unknown blueprint',
          pilot.refineryId,
          continuous('refine_gold'),
          404,
          'blueprint_not_found',
        ],
        [
          'a blueprint of another building type',
          pilot.refineryId,
          continuous('assemble_rig_kits'),
          409,
          'blueprint_not_runnable_in_building',
        ],
        [
          'a building that runs no blueprint',
          storageId ?? '',
          continuous('refine_metal_plates'),
          409,
          'blueprint_not_runnable_in_building',
        ],
        [
          'a building under construction',
          constructingId ?? '',
          continuous('assemble_rig_kits'),
          409,
          'building_under_construction',
        ],
        [
          'a level below building_level_min',
          pilot.refineryId,
          continuous('refine_coolant_cells'),
          409,
          'building_level_too_low',
        ],
        [
          'a batch above global_rules.max_batch_cycles',
          pilot.refineryId,
          {
            blueprint_id: 'refine_metal_plates',
            mode: 'batch',
            batch_count: testGameConfig.stationRules.maxBatchCycles + 1,
          },
          400,
          'invalid_batch_count',
        ],
        [
          'a batch above the factory_jobs integer columns',
          pilot.refineryId,
          { blueprint_id: 'refine_metal_plates', mode: 'batch', batch_count: 2 ** 31 },
          400,
          'invalid_batch_count',
        ],
        [
          'a batch without a count',
          pilot.refineryId,
          { blueprint_id: 'refine_metal_plates', mode: 'batch' },
          400,
          'invalid_payload',
        ],
      ]
      for (const [name, buildingId, payload, status, code] of cases) {
        const response = await startProduction(app, pilot, buildingId, payload)
        expect(response.statusCode, name).toBe(status)
        expect(response.json<{ error: string }>().error, name).toBe(code)
      }

      const stops: Array<[string, string, string]> = [
        ['an unknown building', unknownUuid, 'building_not_found'],
        ["another player's building", rival.refineryId, 'building_not_found'],
        ['a building without a job', pilot.refineryId, 'factory_job_not_found'],
      ]
      for (const [name, buildingId, code] of stops) {
        const response = await stopProduction(app, pilot, buildingId)
        expect(response.statusCode, name).toBe(404)
        expect(response.json<{ error: string }>().error, name).toBe(code)
      }

      expect(await readStation(app, pilot)).toEqual(before)
    })
  })
})
