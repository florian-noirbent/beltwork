import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { db, pool, type Database } from '../db/client.js'
import { withStationLock } from '../db/row-locks.js'
import { domainEvents } from '../db/schema.js'
import { createTestServices } from '../test/createTestServices.js'
import { createTestClock, TEST_CLOCK_START } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { createTestLogger } from '../test/testLogger.js'
import {
  backendPid,
  beginHeldTransaction,
  createDeferred,
  holdStationLock,
  waitUntilBlockedBy,
} from '../test/rowLocks.js'
import { buildTestServerWithServices } from '../test/testServer.js'
import {
  prefetchDueEventsWindow,
  processDueDomainEventById,
  processDueDomainEventsOnce,
  readDomainEventBacklog,
  type ProcessDomainEventResult,
} from './domain-events.service.js'
import {
  registerStationDomainEventHandler,
  registerWorldDomainEventHandler,
} from './domain-events/types.js'
import { STATION_BUILDING_UPGRADE_FINALIZE_EVENT_TYPE } from './station.service.js'

function parseValuePayload(payloadJson: unknown): { value: number } | null {
  const parsed = z.object({ value: z.number() }).safeParse(payloadJson)
  return parsed.success ? { value: parsed.data.value } : null
}

/**
 * Inserts a player and a station simulated up to `TEST_CLOCK_START`, so that a settle at a test
 * clock time does not start from the real time of the database.
 */
async function seedStation(stationId: string, playerId: string) {
  await pool.query(`insert into players (id, display_name, auth_type) values ($1, $2, 'guest')`, [
    playerId,
    'Test Agent',
  ])
  await pool.query(
    `insert into stations (id, player_id, x, y, spawned_at, last_simulated_at)
     values ($1, $2, 0, 0, $3, $3)`,
    [stationId, playerId, TEST_CLOCK_START],
  )
}

/** Inserts an event row. A `null` station makes it world-scoped. */
async function insertDomainEvent(params: {
  eventId: string
  stationId: string | null
  eventType: string
  payload: Record<string, unknown>
  dueAt: Date
}) {
  await pool.query(
    `insert into domain_events (id, scope_type, scope_id, station_id, event_type, payload_json, idempotency_key, due_at)
     values ($1, $2, $3, $3, $4, $5::jsonb, $6, $7)`,
    [
      params.eventId,
      params.stationId === null ? 'world' : 'station',
      params.stationId,
      params.eventType,
      JSON.stringify(params.payload),
      `event-${params.eventId}`,
      params.dueAt,
    ],
  )
}

type EventRowState = {
  dueAt: Date
  attempts: number
  lastError: string | null
  nextAttemptAt: Date | null
  failedAt: Date | null
}

async function selectEventState(eventId: string): Promise<EventRowState | undefined> {
  const result = await pool.query<EventRowState>(
    `select due_at as "dueAt", attempts, last_error as "lastError",
            next_attempt_at as "nextAttemptAt", failed_at as "failedAt"
     from domain_events where id = $1`,
    [eventId],
  )
  return result.rows[0]
}

async function eventExists(eventId: string): Promise<boolean> {
  const queryResult = await pool.query(`select id from domain_events where id = $1`, [eventId])
  return queryResult.rows.length > 0
}

async function journalEntryCount(): Promise<number> {
  const queryResult = await pool.query<{ count: number }>(
    `select count(*)::integer as count from player_journal_entries`,
  )
  return queryResult.rows[0]?.count ?? 0
}

describe('processDueDomainEventById', () => {
  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'dispatches by event type via handler registry',
    async () => {
      await clearTestDatabase()

      const stationId = '00000000-0000-0000-0000-000000000140'
      const playerId = '00000000-0000-0000-0000-000000000040'
      const eventId = '00000000-0000-0000-0000-000000000340'
      const eventType = 'tests.domain-events.dispatch.v1'
      await seedStation(stationId, playerId)

      let handledPayload: unknown = null
      const testServices = createTestServices({
        domainEventHandlers: {
          [eventType]: registerStationDomainEventHandler({
            parsePayload: parseValuePayload,
            async handle(input) {
              handledPayload = input.payload
              await input.tx.delete(domainEvents).where(eq(domainEvents.id, input.eventId))
            },
          }),
        },
      })

      await insertDomainEvent({
        eventId,
        stationId,
        eventType,
        payload: { value: 7 },
        dueAt: new Date('2026-03-11T17:30:00.000Z'),
      })

      const result = await processDueDomainEventById(testServices, eventId)

      expect(result).toBe('processed')
      expect(handledPayload).toEqual({ value: 7 })
      expect(await eventExists(eventId)).toBe(false)
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'leaves an event that is not due yet at the clock time unprocessed',
    async () => {
      await clearTestDatabase()

      const stationId = '00000000-0000-0000-0000-000000000149'
      const playerId = '00000000-0000-0000-0000-000000000049'
      const eventId = '00000000-0000-0000-0000-000000000349'
      const eventType = 'tests.domain-events.not-due.v1'
      await seedStation(stationId, playerId)

      const dueAt = new Date('2026-03-11T18:30:00.000Z')
      const clock = createTestClock(new Date(dueAt.getTime() - 1))
      let handledCount = 0
      const testServices = createTestServices({
        clock,
        domainEventHandlers: {
          [eventType]: registerStationDomainEventHandler({
            parsePayload: parseValuePayload,
            async handle(input) {
              handledCount += 1
              await input.tx.delete(domainEvents).where(eq(domainEvents.id, input.eventId))
            },
          }),
        },
      })
      await insertDomainEvent({ eventId, stationId, eventType, payload: { value: 1 }, dueAt })

      const early = await processDueDomainEventById(testServices, eventId)

      expect(early).toBe('not_due')
      expect(handledCount).toBe(0)
      expect(await eventExists(eventId)).toBe(true)

      clock.set(dueAt)
      const onTime = await processDueDomainEventById(testServices, eventId)

      expect(onTime).toBe('processed')
      expect(handledCount).toBe(1)
      expect(await eventExists(eventId)).toBe(false)
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'warns and deletes unsupported event types',
    async () => {
      await clearTestDatabase()

      const stationId = '00000000-0000-0000-0000-000000000141'
      const playerId = '00000000-0000-0000-0000-000000000041'
      const eventId = '00000000-0000-0000-0000-000000000341'
      await seedStation(stationId, playerId)

      const logger = createTestLogger()
      const testServices = createTestServices({ domainEventHandlers: {}, logger })
      await insertDomainEvent({
        eventId,
        stationId,
        eventType: 'tests.domain-events.unsupported.v1',
        payload: { anything: true },
        dueAt: new Date('2026-03-11T17:31:00.000Z'),
      })

      const result = await processDueDomainEventById(testServices, eventId)

      expect(result).toBe('processed')
      expect(await eventExists(eventId)).toBe(false)
      expect(logger.warn).toHaveBeenCalledWith(
        { eventId, eventType: 'tests.domain-events.unsupported.v1' },
        'domain_event_unsupported_type',
      )
      expect(await journalEntryCount()).toBe(0)
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'warns and deletes events with invalid payload',
    async () => {
      await clearTestDatabase()

      const stationId = '00000000-0000-0000-0000-000000000142'
      const playerId = '00000000-0000-0000-0000-000000000042'
      const eventId = '00000000-0000-0000-0000-000000000342'
      const eventType = 'tests.domain-events.invalid-payload.v1'
      await seedStation(stationId, playerId)

      let handleCalled = false
      const logger = createTestLogger()
      const testServices = createTestServices({
        domainEventHandlers: {
          [eventType]: registerStationDomainEventHandler({
            parsePayload() {
              return null
            },
            handle() {
              handleCalled = true
              return Promise.resolve()
            },
          }),
        },
        logger,
      })

      await insertDomainEvent({
        eventId,
        stationId,
        eventType,
        payload: { broken: 'payload' },
        dueAt: new Date('2026-03-11T17:32:00.000Z'),
      })

      const result = await processDueDomainEventById(testServices, eventId)

      expect(result).toBe('processed')
      expect(handleCalled).toBe(false)
      expect(await eventExists(eventId)).toBe(false)
      expect(logger.warn).toHaveBeenCalledWith(
        { eventId, eventType },
        'domain_event_invalid_payload',
      )
      expect(await journalEntryCount()).toBe(0)
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'waits for the transaction that holds the station lock, then finalizes the upgrade',
    async () => {
      await clearTestDatabase()

      const stationId = '00000000-0000-0000-0000-000000000103'
      const playerId = '00000000-0000-0000-0000-000000000003'
      const buildingId = '00000000-0000-0000-0000-000000000201'
      const eventId = '00000000-0000-0000-0000-000000000301'
      const upgradeStartedAt = new Date('2026-03-11T18:10:00.000Z')
      // An event of the old type, as the upgrade command queued it: due when the upgrade finishes,
      // 60 seconds after its start, the fixed duration of every upgrade before roadmap item P2-04.
      const upgradeFinishAt = new Date(upgradeStartedAt.getTime() + 60_000)

      await seedStation(stationId, playerId)
      await pool.query(
        `insert into station_buildings (id, station_id, slot_index, building_type, level, status, upgrade_started_at, finish_at)
         values ($1, $2, 1, 'storage', 1, 'upgrading', $3, $4)`,
        [buildingId, stationId, upgradeStartedAt, upgradeFinishAt],
      )
      await pool.query(
        `insert into domain_events (id, scope_type, scope_id, station_id, event_type, payload_json, idempotency_key, due_at)
         values ($1, 'station', $2, $2, $3, $4::jsonb, $5, $6)`,
        [
          eventId,
          stationId,
          STATION_BUILDING_UPGRADE_FINALIZE_EVENT_TYPE,
          JSON.stringify({
            building_id: buildingId,
            upgrade_started_at: upgradeStartedAt.toISOString(),
          }),
          `event-${eventId}`,
          upgradeFinishAt,
        ],
      )
      const clock = createTestClock(new Date('2026-03-11T18:11:02.000Z'))
      const processingServices = createTestServices({ clock })

      // Another transaction (a command, or a worker running another event of the station) holds
      // the station lock. The processor waits for it instead of giving up.
      const holder = await holdStationLock(stationId)
      let processing: Promise<ProcessDomainEventResult>
      try {
        processing = processDueDomainEventById(processingServices, eventId)
        await waitUntilBlockedBy(holder.pid)

        const [buildingDuringLock] = (
          await pool.query<{ level: number; upgrade_started_at: Date | null }>(
            `select level, upgrade_started_at from station_buildings where id = $1 limit 1`,
            [buildingId],
          )
        ).rows
        expect(buildingDuringLock?.level).toBe(1)
        expect(buildingDuringLock?.upgrade_started_at).not.toBeNull()
        expect(await eventExists(eventId)).toBe(true)

        // Time passes while the processor waits. The journal entry is still dated at the due time.
        clock.advance(1_000)
      } finally {
        await holder.commit()
      }

      expect(await processing).toBe('processed')

      const [buildingAfterProcess] = (
        await pool.query<{ level: number; upgrade_started_at: Date | null }>(
          `select level, upgrade_started_at from station_buildings where id = $1 limit 1`,
          [buildingId],
        )
      ).rows
      expect(buildingAfterProcess?.level).toBe(2)
      expect(buildingAfterProcess?.upgrade_started_at).toBeNull()

      const eventAfterProcess = await pool.query(`select id from domain_events where id = $1`, [
        eventId,
      ])
      expect(eventAfterProcess.rows).toHaveLength(0)

      const journalEntriesResult = await pool.query(
        `select importance, description, occurred_at from player_journal_entries order by occurred_at desc limit 1`,
      )
      expect(journalEntriesResult.rows).toHaveLength(1)
      // Dated at the upgrade's finish, the event's due time, not at the clock time it was
      // processed (18:11:03).
      expect(journalEntriesResult.rows[0]).toMatchObject({
        importance: 'important',
        description: 'Storage upgraded to level 2!',
        occurred_at: upgradeFinishAt,
      })
    },
  )
})

describe('processDueDomainEventById retries', () => {
  const retryPolicy = { maxAttempts: 4, baseDelayMs: 1_000, maxDelayMs: 3_000 }

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'retries a throwing handler with growing delays, then parks it',
    async () => {
      await clearTestDatabase()

      const stationId = '00000000-0000-0000-0000-000000000150'
      const playerId = '00000000-0000-0000-0000-000000000050'
      const eventId = '00000000-0000-0000-0000-000000000350'
      const eventType = 'tests.domain-events.always-throws.v1'
      await seedStation(stationId, playerId)

      const dueAt = new Date('2026-03-11T18:00:00.000Z')
      const clock = createTestClock(dueAt)
      const logger = createTestLogger()
      const effectiveTimes: Date[] = []
      const testServices = createTestServices({
        clock,
        logger,
        domainEventHandlers: {
          [eventType]: registerStationDomainEventHandler({
            parsePayload: parseValuePayload,
            async handle(input) {
              effectiveTimes.push(input.effectiveAt)
              // Rolled back with the rest of the attempt.
              await input.tx.delete(domainEvents).where(eq(domainEvents.id, input.eventId))
              throw new Error(`boom ${effectiveTimes.length}`)
            },
          }),
        },
      })
      await insertDomainEvent({ eventId, stationId, eventType, payload: { value: 1 }, dueAt })

      const delays: number[] = []
      for (let attempt = 1; attempt < retryPolicy.maxAttempts; attempt += 1) {
        const failedAt = clock.now()
        expect(await processDueDomainEventById(testServices, eventId, { retryPolicy })).toBe(
          'retry_scheduled',
        )

        const state = await selectEventState(eventId)
        expect(state).toMatchObject({
          dueAt,
          attempts: attempt,
          lastError: `boom ${attempt}`,
          failedAt: null,
        })
        const nextAttemptAt = state?.nextAttemptAt
        if (!nextAttemptAt) {
          throw new Error('no next attempt scheduled')
        }
        delays.push(nextAttemptAt.getTime() - failedAt.getTime())

        // Not before its next attempt, and the agent does not select it either.
        clock.set(new Date(nextAttemptAt.getTime() - 1))
        expect(await processDueDomainEventById(testServices, eventId, { retryPolicy })).toBe(
          'not_due',
        )
        expect(await prefetchDueEventsWindow(testServices, clock.now())).toEqual([])
        expect(await prefetchDueEventsWindow(testServices, nextAttemptAt)).toEqual([
          { id: eventId, attemptAt: nextAttemptAt },
        ])
        clock.set(nextAttemptAt)
      }

      // Each delay doubles, up to the cap.
      expect(delays).toEqual([1_000, 2_000, 3_000])

      const parkedAt = clock.now()
      expect(await processDueDomainEventById(testServices, eventId, { retryPolicy })).toBe('failed')
      expect(await selectEventState(eventId)).toEqual({
        dueAt,
        attempts: retryPolicy.maxAttempts,
        lastError: `boom ${retryPolicy.maxAttempts}`,
        nextAttemptAt: null,
        failedAt: parkedAt,
      })

      // Parked: never selected or run again.
      clock.advance(3_600_000)
      expect(await prefetchDueEventsWindow(testServices, clock.now())).toEqual([])
      expect(await processDueDomainEventById(testServices, eventId, { retryPolicy })).toBe(
        'superseded',
      )

      // Every attempt ran at the event's due time.
      expect(effectiveTimes).toEqual(Array.from({ length: retryPolicy.maxAttempts }, () => dueAt))
      expect(logger.warn).toHaveBeenCalledTimes(retryPolicy.maxAttempts - 1)
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ eventId, eventType, attempts: 1 }),
        'domain_event_retry_scheduled',
      )
      expect(logger.error).toHaveBeenCalledTimes(1)
      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ eventId, eventType, attempts: retryPolicy.maxAttempts }),
        'domain_event_failed',
      )
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'runs the other due events while one of them fails',
    async () => {
      await clearTestDatabase()

      const stationId = '00000000-0000-0000-0000-000000000151'
      const playerId = '00000000-0000-0000-0000-000000000051'
      const failingEventId = '00000000-0000-0000-0000-000000000351'
      const healthyEventId = '00000000-0000-0000-0000-000000000352'
      const failingType = 'tests.domain-events.fails.v1'
      const healthyType = 'tests.domain-events.succeeds.v1'
      await seedStation(stationId, playerId)

      const dueAt = new Date('2026-03-11T18:00:00.000Z')
      const testServices = createTestServices({
        clock: createTestClock(dueAt),
        domainEventHandlers: {
          [failingType]: registerStationDomainEventHandler({
            parsePayload: parseValuePayload,
            handle() {
              return Promise.reject(new Error('handler failed'))
            },
          }),
          [healthyType]: registerStationDomainEventHandler({
            parsePayload: parseValuePayload,
            async handle(input) {
              await input.tx.delete(domainEvents).where(eq(domainEvents.id, input.eventId))
            },
          }),
        },
      })
      // The failing event comes first.
      await insertDomainEvent({
        eventId: failingEventId,
        stationId,
        eventType: failingType,
        payload: { value: 1 },
        dueAt: new Date(dueAt.getTime() - 1),
      })
      await insertDomainEvent({
        eventId: healthyEventId,
        stationId,
        eventType: healthyType,
        payload: { value: 2 },
        dueAt,
      })

      expect(await processDueDomainEventsOnce(testServices)).toBe(1)
      expect(await eventExists(healthyEventId)).toBe(false)
      expect(await selectEventState(failingEventId)).toMatchObject({
        attempts: 1,
        lastError: 'handler failed',
      })
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'does not record a failure for an event that was moved before the failure was written',
    async () => {
      await clearTestDatabase()

      const stationId = '00000000-0000-0000-0000-000000000152'
      const playerId = '00000000-0000-0000-0000-000000000052'
      const eventId = '00000000-0000-0000-0000-000000000353'
      const eventType = 'tests.domain-events.moved-after-failure.v1'
      await seedStation(stationId, playerId)

      const dueAt = new Date('2026-03-11T18:00:00.000Z')
      const movedDueAt = new Date('2026-03-11T19:00:00.000Z')
      const logger = createTestLogger()
      let commandLock: Promise<void> | undefined
      let commandEnded = false
      const command = await beginHeldTransaction()
      // PostgreSQL does not promise the station lock to the queued command when the failed
      // attempt rolls back: a transaction that asks for the lock at that instant may take it
      // first. The processor therefore opens the transaction that writes the failure only once
      // the command holds the lock, which is the order this test is about.
      const transactionAfterCommandLock: Database['transaction'] = async (transaction, config) => {
        await commandLock
        return db.transaction(transaction, config)
      }
      const gatedDb = new Proxy(db, {
        get: (target, property, receiver): unknown =>
          property === 'transaction'
            ? transactionAfterCommandLock
            : Reflect.get(target, property, receiver),
      })
      try {
        const testServices = createTestServices({
          db: gatedDb,
          clock: createTestClock(dueAt),
          logger,
          domainEventHandlers: {
            [eventType]: registerStationDomainEventHandler({
              parsePayload: parseValuePayload,
              async handle(input) {
                // A command for the same station queues for the station lock while the handler
                // holds it. It gets the lock when the failed attempt rolls back, before the
                // processor can write the failure.
                commandLock = command.query(
                  'select id from stations where id = $1 for no key update',
                  [input.stationId],
                )
                await waitUntilBlockedBy(await backendPid(input.tx))
                throw new Error('handler failed')
              },
            }),
          },
        })
        await insertDomainEvent({ eventId, stationId, eventType, payload: { value: 1 }, dueAt })

        const processing = processDueDomainEventById(testServices, eventId)
        await waitUntilBlockedBy(command.pid)
        await commandLock
        // The command moves the event, as a settle moves the wake row.
        await command.query('update domain_events set due_at = $2 where id = $1', [
          eventId,
          movedDueAt,
        ])
        commandEnded = true
        await command.commit()

        expect(await processing).toBe('superseded')
      } finally {
        if (!commandEnded) {
          await command.commit()
        }
      }

      expect(await selectEventState(eventId)).toEqual({
        dueAt: movedDueAt,
        attempts: 0,
        lastError: null,
        nextAttemptAt: null,
        failedAt: null,
      })
      expect(logger.info).toHaveBeenCalledWith(
        expect.objectContaining({ eventId, eventType }),
        'domain_event_failure_superseded',
      )
    },
  )
})

describe('processDueDomainEventById claims', () => {
  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'never lets two workers process the same station event',
    async () => {
      await clearTestDatabase()

      const stationId = '00000000-0000-0000-0000-000000000160'
      const playerId = '00000000-0000-0000-0000-000000000060'
      const eventId = '00000000-0000-0000-0000-000000000360'
      const eventType = 'tests.domain-events.two-workers.v1'
      await seedStation(stationId, playerId)

      const handlerEntered = createDeferred<number>()
      const handlerMayGo = createDeferred()
      let handledCount = 0
      const testServices = createTestServices({
        domainEventHandlers: {
          [eventType]: registerStationDomainEventHandler({
            parsePayload: parseValuePayload,
            async handle(input) {
              handledCount += 1
              handlerEntered.resolve(await backendPid(input.tx))
              await handlerMayGo.promise
              await input.tx.delete(domainEvents).where(eq(domainEvents.id, input.eventId))
            },
          }),
        },
      })
      await insertDomainEvent({
        eventId,
        stationId,
        eventType,
        payload: { value: 1 },
        dueAt: TEST_CLOCK_START,
      })

      const first = processDueDomainEventById(testServices, eventId)
      let second: Promise<ProcessDomainEventResult> | undefined
      try {
        const firstPid = await handlerEntered.promise
        // The second worker read the row before the first deleted it, and waits for the station.
        second = processDueDomainEventById(testServices, eventId)
        await waitUntilBlockedBy(firstPid)
      } finally {
        handlerMayGo.resolve()
      }

      expect(await first).toBe('processed')
      expect(await second).toBe('superseded')
      expect(handledCount).toBe(1)
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'skips an event that was moved to a later time while it waited for the station lock',
    async () => {
      await clearTestDatabase()

      const stationId = '00000000-0000-0000-0000-000000000161'
      const playerId = '00000000-0000-0000-0000-000000000061'
      const eventId = '00000000-0000-0000-0000-000000000361'
      const eventType = 'tests.domain-events.moved.v1'
      await seedStation(stationId, playerId)

      let handledCount = 0
      const testServices = createTestServices({
        domainEventHandlers: {
          [eventType]: registerStationDomainEventHandler({
            parsePayload: parseValuePayload,
            handle() {
              handledCount += 1
              return Promise.resolve()
            },
          }),
        },
      })
      await insertDomainEvent({
        eventId,
        stationId,
        eventType,
        payload: { value: 1 },
        dueAt: TEST_CLOCK_START,
      })
      const movedDueAt = new Date(TEST_CLOCK_START.getTime() + 60_000)

      const holder = await holdStationLock(stationId)
      let processing: Promise<ProcessDomainEventResult> | undefined
      try {
        processing = processDueDomainEventById(testServices, eventId)
        await waitUntilBlockedBy(holder.pid)
        // The transaction that holds the station lock moves the event, as a settle moves the
        // station's wake row.
        await pool.query('update domain_events set due_at = $2 where id = $1', [
          eventId,
          movedDueAt,
        ])
      } finally {
        await holder.commit()
      }

      expect(await processing).toBe('superseded')
      expect(handledCount).toBe(0)
      expect(await selectEventState(eventId)).toMatchObject({ dueAt: movedDueAt, attempts: 0 })
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'claims a world-scoped event directly, and a second worker skips it instead of waiting',
    async () => {
      await clearTestDatabase()

      const eventId = '00000000-0000-0000-0000-000000000362'
      const eventType = 'tests.domain-events.world.v1'

      const handlerEntered = createDeferred()
      const handlerMayGo = createDeferred()
      const contexts: Record<string, unknown>[] = []
      const testServices = createTestServices({
        domainEventHandlers: {
          [eventType]: registerWorldDomainEventHandler({
            parsePayload: parseValuePayload,
            async handle(input) {
              contexts.push({ ...input, tx: undefined, services: undefined })
              handlerEntered.resolve()
              await handlerMayGo.promise
              await input.tx.delete(domainEvents).where(eq(domainEvents.id, input.eventId))
            },
          }),
        },
      })
      await insertDomainEvent({
        eventId,
        stationId: null,
        eventType,
        payload: { value: 3 },
        dueAt: TEST_CLOCK_START,
      })

      const first = processDueDomainEventById(testServices, eventId)
      try {
        await handlerEntered.promise
        // The first worker holds the row: the second returns at once.
        expect(await processDueDomainEventById(testServices, eventId)).toBe('superseded')
      } finally {
        handlerMayGo.resolve()
      }

      expect(await first).toBe('processed')
      expect(await eventExists(eventId)).toBe(false)
      expect(contexts).toEqual([
        {
          tx: undefined,
          services: undefined,
          eventId,
          effectiveAt: TEST_CLOCK_START,
          payload: { value: 3 },
        },
      ])
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'refuses the station lock to the handler of a world-scoped event',
    async () => {
      await clearTestDatabase()

      const stationId = '00000000-0000-0000-0000-000000000164'
      const playerId = '00000000-0000-0000-0000-000000000064'
      const eventId = '00000000-0000-0000-0000-000000000364'
      const eventType = 'tests.domain-events.world-locks-station.v1'
      await seedStation(stationId, playerId)

      let reachedAfterLock = false
      const testServices = createTestServices({
        domainEventHandlers: {
          [eventType]: registerWorldDomainEventHandler({
            parsePayload: parseValuePayload,
            async handle(input) {
              await withStationLock(input.tx, stationId)
              reachedAfterLock = true
            },
          }),
        },
      })
      await insertDomainEvent({
        eventId,
        stationId: null,
        eventType,
        payload: { value: 1 },
        dueAt: TEST_CLOCK_START,
      })

      // The lock is refused before any statement runs, and the refusal is a failed attempt.
      expect(await processDueDomainEventById(testServices, eventId)).toBe('retry_scheduled')
      expect(reachedAfterLock).toBe(false)
      const state = await selectEventState(eventId)
      expect(state?.attempts).toBe(1)
      expect(state?.lastError).toContain('must not lock a station')

      // Only that transaction is refused: another one takes the station lock at once.
      const holder = await holdStationLock(stationId)
      await holder.commit()
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'warns and deletes an event whose handler has the other scope',
    async () => {
      await clearTestDatabase()

      const eventId = '00000000-0000-0000-0000-000000000363'
      const eventType = 'tests.domain-events.scope-mismatch.v1'
      let handleCalled = false
      const logger = createTestLogger()
      const testServices = createTestServices({
        logger,
        domainEventHandlers: {
          [eventType]: registerStationDomainEventHandler({
            parsePayload: parseValuePayload,
            handle() {
              handleCalled = true
              return Promise.resolve()
            },
          }),
        },
      })
      await insertDomainEvent({
        eventId,
        stationId: null,
        eventType,
        payload: { value: 1 },
        dueAt: TEST_CLOCK_START,
      })

      expect(await processDueDomainEventById(testServices, eventId)).toBe('processed')
      expect(handleCalled).toBe(false)
      expect(await eventExists(eventId)).toBe(false)
      expect(logger.warn).toHaveBeenCalledWith(
        { eventId, eventType },
        'domain_event_scope_mismatch',
      )
    },
  )
})

describe('domain event observability', () => {
  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'counts each run by type and result, and logs a processed event with its lag',
    async () => {
      await clearTestDatabase()

      const stationId = '00000000-0000-0000-0000-000000000190'
      const playerId = '00000000-0000-0000-0000-000000000090'
      const okEventId = '00000000-0000-0000-0000-000000000390'
      const failingEventId = '00000000-0000-0000-0000-000000000391'
      const okType = 'tests.domain-events.metrics-ok.v1'
      const failingType = 'tests.domain-events.metrics-fails.v1'
      await seedStation(stationId, playerId)

      const dueAt = TEST_CLOCK_START
      const clock = createTestClock(new Date(dueAt.getTime() + 30_000))
      const logger = createTestLogger()
      const testServices = createTestServices({
        clock,
        logger,
        domainEventHandlers: {
          [okType]: registerStationDomainEventHandler({
            parsePayload: parseValuePayload,
            async handle(input) {
              await input.tx.delete(domainEvents).where(eq(domainEvents.id, input.eventId))
            },
          }),
          [failingType]: registerStationDomainEventHandler({
            parsePayload: parseValuePayload,
            handle() {
              return Promise.reject(new Error('boom'))
            },
          }),
        },
      })
      await insertDomainEvent({
        eventId: okEventId,
        stationId,
        eventType: okType,
        payload: { value: 1 },
        dueAt,
      })
      await insertDomainEvent({
        eventId: failingEventId,
        stationId,
        eventType: failingType,
        payload: { value: 1 },
        dueAt,
      })
      const retryPolicy = { maxAttempts: 2, baseDelayMs: 1_000, maxDelayMs: 1_000 }

      expect(await processDueDomainEventById(testServices, okEventId)).toBe('processed')
      expect(await processDueDomainEventById(testServices, okEventId)).toBe('superseded')
      expect(await processDueDomainEventById(testServices, failingEventId, { retryPolicy })).toBe(
        'retry_scheduled',
      )
      expect(await processDueDomainEventById(testServices, failingEventId, { retryPolicy })).toBe(
        'not_due',
      )
      clock.advance(1_000)
      expect(await processDueDomainEventById(testServices, failingEventId, { retryPolicy })).toBe(
        'failed',
      )

      const { domainEventRuns, domainEventDuration, domainEventStartLag } = testServices.metrics
      expect(domainEventRuns.get({ event_type: okType, result: 'processed' })).toBe(1)
      // The row was gone before it was read, so its type is unknown.
      expect(domainEventRuns.get({ event_type: 'unknown', result: 'superseded' })).toBe(1)
      expect(domainEventRuns.get({ event_type: failingType, result: 'retry_scheduled' })).toBe(1)
      expect(domainEventRuns.get({ event_type: failingType, result: 'not_due' })).toBe(1)
      expect(domainEventRuns.get({ event_type: failingType, result: 'failed' })).toBe(1)

      // Duration and lag only for the runs that reached the handler.
      expect(domainEventDuration.count({ event_type: okType, result: 'processed' })).toBe(1)
      expect(
        domainEventDuration.count({ event_type: failingType, result: 'retry_scheduled' }),
      ).toBe(1)
      expect(domainEventDuration.count({ event_type: failingType, result: 'failed' })).toBe(1)
      expect(domainEventStartLag.count({ event_type: okType })).toBe(1)
      expect(domainEventStartLag.count({ event_type: failingType })).toBe(2)
      const rendered = await testServices.metrics.registry.render()
      // 30 seconds late, by the services' clock.
      expect(rendered).toContain(
        `beltwork_domain_event_start_lag_seconds_sum{event_type="${okType}"} 30`,
      )

      expect(logger.info).toHaveBeenCalledWith(
        {
          eventId: okEventId,
          eventType: okType,
          previousAttempts: 0,
          lagMs: 30_000,
          durationMs: expect.any(Number) as number,
        },
        'domain_event_processed',
      )
      expect(logger.info).not.toHaveBeenCalledWith(
        expect.objectContaining({ eventId: failingEventId }),
        'domain_event_processed',
      )
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'reads the backlog: due events, the age of the oldest, and parked events',
    async () => {
      await clearTestDatabase()

      const stationId = '00000000-0000-0000-0000-000000000191'
      const playerId = '00000000-0000-0000-0000-000000000091'
      await seedStation(stationId, playerId)
      const clock = createTestClock()
      const now = clock.now().getTime()
      const testServices = createTestServices({ clock })

      expect(await readDomainEventBacklog(testServices)).toEqual({
        dueCount: 0,
        oldestDueAgeSeconds: 0,
        failedCount: 0,
      })

      const events = [
        // Due 60 seconds ago.
        { id: '00000000-0000-0000-0000-000000000392', dueAt: new Date(now - 60_000) },
        // Due in a minute: pending, not due.
        { id: '00000000-0000-0000-0000-000000000393', dueAt: new Date(now + 60_000) },
        // Parked.
        { id: '00000000-0000-0000-0000-000000000394', dueAt: new Date(now - 600_000) },
        // Failed once, next attempt 2 minutes ago: due since its next attempt, not its due time.
        { id: '00000000-0000-0000-0000-000000000395', dueAt: new Date(now - 900_000) },
      ]
      for (const event of events) {
        await insertDomainEvent({
          eventId: event.id,
          stationId,
          // No handler is registered for this type: it still counts.
          eventType: 'tests.domain-events.backlog.v1',
          payload: {},
          dueAt: event.dueAt,
        })
      }
      await pool.query(`update domain_events set failed_at = $2, attempts = 5 where id = $1`, [
        events[2]?.id,
        new Date(now - 300_000),
      ])
      await pool.query(
        `update domain_events set next_attempt_at = $2, attempts = 1 where id = $1`,
        [events[3]?.id, new Date(now - 120_000)],
      )

      expect(await readDomainEventBacklog(testServices)).toEqual({
        dueCount: 2,
        oldestDueAgeSeconds: 120,
        failedCount: 1,
      })

      // The API reports the backlog on GET /metrics.
      const { app } = buildTestServerWithServices({ clock, checkReadiness: async () => {} })
      const metrics = (await app.inject({ method: 'GET', url: '/metrics' })).body
      expect(metrics).toContain('beltwork_domain_events_due 2\n')
      expect(metrics).toContain('beltwork_domain_events_oldest_due_age_seconds 120\n')
      expect(metrics).toContain('beltwork_domain_events_failed 1\n')
    },
  )
})
