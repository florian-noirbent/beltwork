import { stationProfileResponseSchema } from '@beltwork/contracts'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '../db/client.js'
import { players, stationNetWorth, stations } from '../db/schema.js'
import { mapRules } from '../map/config.js'
import { insertStoredStanding } from '../test/netWorthFixtures.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import { createTestClock, TEST_CLOCK_START } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { testGameCatalog } from '../test/testGameConfig.js'
import { buildTestServerWithServices } from '../test/testServer.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'
const PLAYER_ID = '00000000-0000-4000-8000-000000000001'
const RICHER_ID = '00000000-0000-4000-8000-000000000002'

async function startViewer() {
  await clearTestDatabase()
  const stationId = await insertStoredStanding({ playerId: PLAYER_ID, name: 'Ada', credits: 500 })
  await db
    .update(players)
    .set({ portrait: 7, lastSeenAt: TEST_CLOCK_START })
    .where(eq(players.id, PLAYER_ID))
  const clock = createTestClock()
  const { app, services } = buildTestServerWithServices({ clock })

  async function read(id = stationId) {
    const started = await app.inject({ method: 'POST', url: '/v1/session/start-now' })
    return app.inject({
      method: 'GET',
      url: `/v1/stations/${id}/profile`,
      headers: { cookie: getSessionCookiePair(started.headers['set-cookie']) },
    })
  }
  return {
    clock,
    stationId,
    read,
    readProfile: async () => stationProfileResponseSchema.parse((await read()).json()),
    throttleMs: services.env.LAST_SEEN_THROTTLE_SECONDS * 1000,
  }
}

describe.runIf(runDbTests)('GET /v1/stations/:id/profile', () => {
  it("shows the owner's portrait, name, rank and net worth", async () => {
    const { readProfile, stationId } = await startViewer()
    await insertStoredStanding({ playerId: RICHER_ID, name: 'Ben', credits: 9_000_000_000 })

    const profile = await readProfile()

    expect(profile).toMatchObject({
      station_id: stationId,
      display_name: 'Ada',
      portrait: 7,
      is_online: true,
      last_seen_at: TEST_CLOCK_START.toISOString(),
    })
    expect(profile.standing?.net_worth_credits).toBe(500)
    expect(profile.standing?.rank).toBeGreaterThan(1)
  })

  it('has no standing for a station with no stored net worth', async () => {
    const { readProfile, stationId } = await startViewer()
    await db.delete(stationNetWorth).where(eq(stationNetWorth.stationId, stationId))

    expect((await readProfile()).standing).toBeNull()
  })

  it('is online until two throttles after the last recorded connection', async () => {
    const { clock, readProfile, throttleMs } = await startViewer()

    clock.advance(2 * throttleMs - 1)
    expect((await readProfile()).is_online).toBe(true)
    clock.advance(1)
    expect(await readProfile()).toMatchObject({
      is_online: false,
      last_seen_at: TEST_CLOCK_START.toISOString(),
    })
  })

  it('does not find a station that the map hides', async () => {
    const { clock, read } = await startViewer()

    clock.advance(mapRules(testGameCatalog).hideStationAfterMs)
    const response = await read()

    expect(response.statusCode).toBe(404)
    expect(response.json()).toEqual({ error: 'station_not_found' })
    expect(await db.select().from(stations).where(eq(stations.playerId, PLAYER_ID))).toHaveLength(1)
  })
})
