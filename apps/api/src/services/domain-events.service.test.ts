import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { pool } from '../db/client.js'
import { domainEvents } from '../db/schema.js'
import { createTestServices } from '../test/createTestServices.js'
import { createTestClock } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { createTestLogger } from '../test/testLogger.js'
import { holdStationLock, waitUntilBlockedBy } from '../test/rowLocks.js'
import {
  processDueDomainEventById,
  type ProcessDomainEventResult,
} from './domain-events.service.js'
import { registerDomainEventHandler } from './domain-events/types.js'
import { STATION_BUILDING_UPGRADE_FINALIZE_EVENT_TYPE } from './station.service.js'

function parseValuePayload(payloadJson: unknown): { value: number } | null {
  const parsed = z.object({ value: z.number() }).safeParse(payloadJson)
  return parsed.success ? { value: parsed.data.value } : null
}

async function seedStation(stationId: string, playerId: string) {
  await pool.query(`insert into players (id, display_name, auth_type) values ($1, $2, 'guest')`, [
    playerId,
    'Test Agent',
  ])
  await pool.query(`insert into stations (id, player_id, x, y) values ($1, $2, 0, 0)`, [
    stationId,
    playerId,
  ])
}

async function insertDomainEvent(params: {
  eventId: string
  stationId: string
  eventType: string
  payload: Record<string, unknown>
  dueAt: Date
}) {
  await pool.query(
    `insert into domain_events (id, station_id, event_type, payload_json, idempotency_key, due_at)
     values ($1, $2, $3, $4::jsonb, $5, $6)`,
    [
      params.eventId,
      params.stationId,
      params.eventType,
      JSON.stringify(params.payload),
      `event-${params.eventId}`,
      params.dueAt,
    ],
  )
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
          [eventType]: registerDomainEventHandler({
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
          [eventType]: registerDomainEventHandler({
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
          [eventType]: registerDomainEventHandler({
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
      expect(logger.warn).toHaveBeenCalledWith({ eventId }, 'domain_event_invalid_payload')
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

      await seedStation(stationId, playerId)
      await pool.query(
        `insert into station_buildings (id, station_id, slot_index, building_type, level, upgrade_started_at)
         values ($1, $2, 1, 'storage', 1, $3)`,
        [buildingId, stationId, upgradeStartedAt],
      )
      await pool.query(
        `insert into domain_events (id, station_id, event_type, payload_json, idempotency_key, due_at)
         values ($1, $2, $3, $4::jsonb, $5, $6)`,
        [
          eventId,
          stationId,
          STATION_BUILDING_UPGRADE_FINALIZE_EVENT_TYPE,
          JSON.stringify({
            building_id: buildingId,
            upgrade_started_at: upgradeStartedAt.toISOString(),
          }),
          `event-${eventId}`,
          new Date(upgradeStartedAt.getTime() + 1_000),
        ],
      )
      const clock = createTestClock(new Date('2026-03-11T18:10:02.000Z'))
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
      // Dated at the event's due time, not at the clock time it was processed (18:10:03).
      expect(journalEntriesResult.rows[0]).toMatchObject({
        importance: 'important',
        description: 'Storage upgraded to level 2!',
        occurred_at: new Date(upgradeStartedAt.getTime() + 1_000),
      })
    },
  )
})
