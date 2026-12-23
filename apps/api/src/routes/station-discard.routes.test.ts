import type { StationSnapshotResponse } from '@beltwork/contracts'
import type { FastifyInstance, LightMyRequestResponse } from 'fastify'
import { describe, expect, it } from 'vitest'
import { pool } from '../db/client.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import { insertBuilding, setStationInventory } from '../test/stationFixtures.js'
import { createTestClock, TEST_CLOCK_START, type TestClock } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { buildTestServer } from '../test/testServer.js'

/**
 * `POST /v1/station/inventory/discard`: goods leave the inventory for nothing, which gets a station
 * over its storage capacity moving again (ADR-0007, section 8).
 */

const runDbTests = process.env.RUN_DB_TESTS === '1'

/** Metals that fill storage at level 1 on their own: 7 500 * 8 000 cm3 = 60 000 000 cm3. */
const METALS_FILLING_STORAGE = 7_500

type Pilot = { app: FastifyInstance; clock: TestClock; cookie: string; stationId: string }

/** A new player whose station has only a storage at level 1, so nothing burns water, and `inventory`. */
async function startPilot(inventory: Record<string, number>): Promise<Pilot> {
  await clearTestDatabase()
  const clock = createTestClock()
  const app = buildTestServer({ checkReadiness: async () => {}, clock })
  const started = await app.inject({ method: 'POST', url: '/v1/session/start-now' })
  const cookie = getSessionCookiePair(started.headers['set-cookie'])
  const station = await app.inject({ method: 'GET', url: '/v1/station', headers: { cookie } })
  const stationId = station.json<StationSnapshotResponse>().id
  await pool.query('delete from station_buildings where station_id = $1', [stationId])
  await pool.query('delete from station_inventory where station_id = $1', [stationId])
  await insertBuilding(stationId, 'storage', 1)
  await setStationInventory(stationId, inventory)
  return { app, clock, cookie, stationId }
}

function discard(
  pilot: Pilot,
  resourceKey: string,
  amount: unknown,
  idempotencyKey?: string,
): Promise<LightMyRequestResponse> {
  return pilot.app.inject({
    method: 'POST',
    url: '/v1/station/inventory/discard',
    headers: {
      cookie: pilot.cookie,
      ...(idempotencyKey === undefined ? {} : { 'idempotency-key': idempotencyKey }),
    },
    payload: { resource_key: resourceKey, amount },
  })
}

function amountOf(response: LightMyRequestResponse, resourceKey: string): number | undefined {
  return response
    .json<StationSnapshotResponse>()
    .inventory.find((line) => line.resource_key === resourceKey)?.amount
}

async function discardRows(stationId: string) {
  const result = await pool.query<{
    importance: string
    description: string
    occurred_at: Date
    metadata: unknown
  }>(
    `select importance::text as importance, description, occurred_at, metadata_json as metadata
     from player_journal_entries
     where station_id = $1 and event_type = 'station.inventory.discarded.v1'
     order by occurred_at, id`,
    [stationId],
  )
  return result.rows
}

describe('POST /v1/station/inventory/discard', () => {
  it.runIf(runDbTests)('takes the goods away, pays nothing and writes the journal', async () => {
    const pilot = await startPilot({ metals: 500, water: 40 })
    const wallet = () =>
      pilot.app.inject({ method: 'GET', url: '/v1/wallet', headers: { cookie: pilot.cookie } })
    const walletBefore = (await wallet()).json<unknown>()

    const response = await discard(pilot, 'metals', 200)

    expect(response.statusCode).toBe(200)
    expect(amountOf(response, 'metals')).toBe(300)
    expect(amountOf(response, 'water')).toBe(40)
    expect((await wallet()).json()).toEqual(walletBefore)
    expect(await discardRows(pilot.stationId)).toEqual([
      {
        importance: 'info',
        description: 'Discarded Metals x200.',
        occurred_at: TEST_CLOCK_START,
        metadata: { resource_key: 'metals', amount: 200 },
      },
    ])
  })

  it.runIf(runDbTests)(
    'takes what the station still holds when that is less, and journals that amount',
    async () => {
      const pilot = await startPilot({ metals: 30 })

      const response = await discard(pilot, 'metals', 50)

      expect(response.statusCode).toBe(200)
      expect(amountOf(response, 'metals')).toBe(0)
      expect(await discardRows(pilot.stationId)).toMatchObject([
        { metadata: { resource_key: 'metals', amount: 30 } },
      ])
    },
  )

  it.runIf(runDbTests)(
    'refuses goods the station does not hold and amounts that are not whole and positive',
    async () => {
      const pilot = await startPilot({ metals: 30 })

      const missing = await discard(pilot, 'water', 1)
      expect(missing.statusCode).toBe(409)
      expect(missing.json()).toEqual({ error: 'insufficient_inventory' })
      for (const amount of [0, -5, 1.5, '10']) {
        const invalid = await discard(pilot, 'metals', amount)
        expect(invalid.statusCode).toBe(400)
        expect(invalid.json()).toMatchObject({ error: 'invalid_payload' })
      }
      expect(await discardRows(pilot.stationId)).toEqual([])
    },
  )

  it.runIf(runDbTests)('discards once for one idempotency key', async () => {
    const pilot = await startPilot({ metals: 100 })

    const first = await discard(pilot, 'metals', 40, 'discard-1')
    const repeated = await discard(pilot, 'metals', 40, 'discard-1')

    expect(repeated.statusCode).toBe(200)
    expect(repeated.json()).toEqual(first.json())
    expect(amountOf(repeated, 'metals')).toBe(60)
    expect(await discardRows(pilot.stationId)).toHaveLength(1)
  })

  it.runIf(runDbTests)(
    'starts a factory that a full storage blocked, once the discard makes room',
    async () => {
      const pilot = await startPilot({ metals: METALS_FILLING_STORAGE + 100 })
      const refineryId = await insertBuilding(pilot.stationId, 'refinery', 2)
      const started = await pilot.app.inject({
        method: 'PUT',
        url: `/v1/station/buildings/${refineryId}/production`,
        headers: { cookie: pilot.cookie },
        payload: { blueprint_id: 'refine_metal_plates', mode: 'continuous' },
      })
      const jobOf = (response: LightMyRequestResponse) =>
        response.json<StationSnapshotResponse>().buildings.find(({ id }) => id === refineryId)
          ?.factory_job
      expect(jobOf(started)).toMatchObject({ status: 'blocked', blocked_reason: 'storage_full' })

      const response = await discard(pilot, 'metals', 1_000)

      expect(jobOf(response)).toMatchObject({ status: 'running', blocked_reason: null })
    },
  )
})
