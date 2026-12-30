import type {
  AuthenticatedSessionResponse,
  AwaySummaryResponse,
  MapSnapshotResponse,
  StationSnapshotResponse,
} from '@beltwork/contracts'
import { distanceUnits } from '@beltwork/domain'
import type { FastifyInstance } from 'fastify'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { STATION_WAKE_EVENT_TYPE } from '../application/ports/station-wake-schedule.js'
import { db } from '../db/client.js'
import { asteroid, domainEvents, playerJournalEntries, players, stations } from '../db/schema.js'
import { recordPlayerConnection } from '../infra/player-connections.js'
import { mapRules } from '../map/config.js'
import {
  ASTEROID_BELT_TOP_UP_EVENT_TYPE,
  topUpAsteroidBelt,
} from '../services/asteroid-belt.service.js'
import { processDueDomainEventsOnce } from '../services/domain-events.service.js'
import { createSessionForPlayer } from '../services/session.service.js'
import { returnHiddenStation } from '../services/station-placement.js'
import { clearTestDatabaseWithIssuingHubs } from '../test/contractFixtures.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import { createTestClock } from '../test/testClock.js'
import { testCatalogWithStationScanGuarantee, testGameCatalog } from '../test/testGameConfig.js'
import { setStationInventory } from '../test/stationFixtures.js'
import { buildTestServerWithServices } from '../test/testServer.js'
import { encodeSignedSessionCookieValue } from '../utils/cookies.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'

const START = new Date('2026-12-09T10:00:00.000Z')
const rules = mapRules(testGameCatalog)
/** The first instant at which a player last seen at `START` has a hidden station. */
const HIDDEN_AT = new Date(START.getTime() + rules.hideStationAfterMs)
const JUST_BEFORE = new Date(HIDDEN_AT.getTime() - 1)

/** A place that the hubs leave free, with room around it. */
const HOME = { x: 5_000, y: 2_000 }

type Player = { playerId: string; stationId: string }

async function startServer() {
  await clearTestDatabaseWithIssuingHubs()
  const clock = createTestClock(START)
  const { app, services } = buildTestServerWithServices({ clock })
  return { app, services, clock }
}

async function seedPlayer(
  name: string,
  position: { x: number; y: number },
  lastSeenAt: Date | null = START,
): Promise<Player> {
  const [player] = await db
    .insert(players)
    .values({ displayName: name, authType: 'local', lastSeenAt })
    .returning({ id: players.id })
  const playerId = player?.id ?? ''
  const [station] = await db
    .insert(stations)
    .values({ playerId, ...position, spawnedAt: START, lastSimulatedAt: START })
    .returning({ id: stations.id })
  return { playerId, stationId: station?.id ?? '' }
}

async function watcherCookie(app: FastifyInstance): Promise<string> {
  const response = await app.inject({ method: 'POST', url: '/v1/session/start-now' })
  expect(response.json<AuthenticatedSessionResponse>().profile.id).toBeTruthy()
  return getSessionCookiePair(response.headers['set-cookie'])
}

async function namesOnMap(app: FastifyInstance, cookie: string): Promise<string[]> {
  const response = await app.inject({ method: 'GET', url: '/v1/map', headers: { cookie } })
  expect(response.statusCode).toBe(200)
  return response.json<MapSnapshotResponse>().stations.map((station) => station.name)
}

async function positionOf({ stationId }: Player) {
  const [row] = await db
    .select({ x: stations.x, y: stations.y })
    .from(stations)
    .where(eq(stations.id, stationId))
  return row
}

async function relocationsOf({ playerId }: Player) {
  const rows = await db
    .select()
    .from(playerJournalEntries)
    .where(eq(playerJournalEntries.playerId, playerId))
  return rows.filter((row) => row.eventType === 'station.relocated.v1')
}

function connection(playerId: string, at: Date) {
  return { playerId, at, throttleSeconds: 300, minAbsenceSeconds: 1_800 }
}

describe.runIf(runDbTests)('inactive stations', () => {
  it('leave the map after a month without a connection, and not before', async () => {
    const { app, clock } = await startServer()
    await seedPlayer('Gone', HOME)
    await seedPlayer('Never Connected', { x: 5_000, y: 7_000 }, null)

    clock.set(JUST_BEFORE)
    const cookie = await watcherCookie(app)
    expect(await namesOnMap(app, cookie)).toEqual(
      expect.arrayContaining(['Gone', 'Never Connected']),
    )

    clock.set(HIDDEN_AT)
    const names = await namesOnMap(app, cookie)
    expect(names).toHaveLength(1)
    expect(names).not.toContain('Gone')
    expect(names).not.toContain('Never Connected')
  })

  it('come back at the same place when it is still valid, without a journal entry', async () => {
    const { app, services, clock } = await startServer()
    const gone = await seedPlayer('Gone', HOME)
    clock.set(HIDDEN_AT)
    const watcher = await watcherCookie(app)

    expect(await returnHiddenStation(services, connection(gone.playerId, HIDDEN_AT))).toBe(true)

    expect(await positionOf(gone)).toEqual(HOME)
    expect(await relocationsOf(gone)).toEqual([])
    expect(await namesOnMap(app, watcher)).toContain('Gone')
  })

  it('come back at the closest valid place when theirs is taken, and the player is told', async () => {
    const { app, clock } = await startServer()
    const startNow = await app.inject({ method: 'POST', url: '/v1/session/start-now' })
    const cookie = getSessionCookiePair(startNow.headers['set-cookie'])
    const playerId = startNow.json<AuthenticatedSessionResponse>().profile.id
    const [own] = await db
      .update(stations)
      .set(HOME)
      .where(eq(stations.playerId, playerId))
      .returning({ id: stations.id })
    const gone = { playerId, stationId: own?.id ?? '' }
    const longAgo = new Date(START.getTime() - rules.hideStationAfterMs)
    await db.update(players).set({ lastSeenAt: longAgo }).where(eq(players.id, playerId))
    await seedPlayer('Neighbour', HOME)
    clock.set(START)

    const response = await app.inject({ method: 'GET', url: '/v1/station', headers: { cookie } })

    expect(response.statusCode).toBe(200)
    const moved = await positionOf(gone)
    if (!moved) {
      throw new Error('the station is gone')
    }
    const { x, y } = response.json<StationSnapshotResponse>()
    expect({ x, y }).toEqual(moved)
    // The neighbour's keep-out radius is a whole number, so its edge holds a valid position.
    expect(distanceUnits(HOME, moved)).toBe(rules.stationSpawnRules.avoidOverlapRadius)
    expect(await namesOnMap(app, cookie)).toHaveLength(2)

    const [entry, ...others] = await relocationsOf(gone)
    expect(others).toEqual([])
    expect(entry).toMatchObject({
      importance: 'warning',
      occurredAt: START,
      metadataJson: { from: HOME, to: moved },
    })
    const summary = await app.inject({
      method: 'GET',
      url: '/v1/journal/away-summary',
      headers: { cookie },
    })
    expect(
      summary.json<AwaySummaryResponse>().summary?.warnings.latest.map((w) => w.event_type),
    ).toContain('station.relocated.v1')
  })

  it('come back away from asteroids that appeared at their place and away from the border', async () => {
    const { services } = await startServer()
    const crowded = await seedPlayer('Crowded', HOME)
    const cornered = await seedPlayer('Cornered', { x: 200, y: 9_900 })
    await db.insert(asteroid).values({
      templateId: 'metal_rich',
      x: HOME.x + 10,
      y: HOME.y,
      remainingUnits: 100,
      isDepleted: false,
    })

    await returnHiddenStation(services, connection(crowded.playerId, HIDDEN_AT))
    await returnHiddenStation(services, connection(cornered.playerId, HIDDEN_AT))

    const minDistance = rules.spawnConstraints.minStationToAsteroidDistance
    expect(await positionOf(crowded)).toEqual({ x: HOME.x + 10 - minDistance, y: HOME.y })
    const border = rules.stationSpawnRules.minBorderDistance
    expect(await positionOf(cornered)).toEqual({ x: border, y: rules.worldBounds.maxY - border })
  })

  it('come back parked where their course had taken them', async () => {
    const { services } = await startServer()
    const gone = await seedPlayer('Gone', HOME)
    await db
      .update(stations)
      .set({ courseToX: HOME.x + 300, courseToY: HOME.y, courseSpeed: 4, courseStartedAt: START })
      .where(eq(stations.id, gone.stationId))

    await returnHiddenStation(services, connection(gone.playerId, HIDDEN_AT))

    const [row] = await db.select().from(stations).where(eq(stations.id, gone.stationId))
    expect(row).toMatchObject({
      x: HOME.x + 300,
      y: HOME.y,
      courseToX: null,
      courseToY: null,
      courseSpeed: null,
      courseStartedAt: null,
    })
    expect(await relocationsOf(gone)).toEqual([])
  })

  it('come back where the water of their course ran out', async () => {
    const { services } = await startServer()
    const gone = await seedPlayer('Gone', HOME)
    await setStationInventory(gone.stationId, { water: 36 })
    await db
      .update(stations)
      .set({ courseToX: HOME.x + 300, courseToY: HOME.y, courseSpeed: 4, courseStartedAt: START })
      .where(eq(stations.id, gone.stationId))

    await returnHiddenStation(services, connection(gone.playerId, HIDDEN_AT))

    // 3.6 water an hour last for 10 hours, at 4 units an hour.
    const [row] = await db.select().from(stations).where(eq(stations.id, gone.stationId))
    expect(row).toMatchObject({ x: HOME.x + 40, y: HOME.y, courseToX: null, courseStartedAt: null })
  })

  it('come back away from the place where a drifting station will park', async () => {
    const { services } = await startServer()
    const gone = await seedPlayer('Gone', HOME)
    const drifting = await seedPlayer('Drifting', { x: HOME.x, y: HOME.y + 1_000 }, HIDDEN_AT)
    await db
      .update(stations)
      .set({ courseToX: HOME.x, courseToY: HOME.y, courseSpeed: 1, courseStartedAt: HIDDEN_AT })
      .where(eq(stations.id, drifting.stationId))

    await returnHiddenStation(services, connection(gone.playerId, HIDDEN_AT))

    const moved = await positionOf(gone)
    expect(distanceUnits(HOME, moved ?? HOME)).toBe(rules.stationSpawnRules.avoidOverlapRadius)
  })

  it('come back once for two requests at once, and never onto each other', async () => {
    const { services } = await startServer()
    const first = await seedPlayer('First', HOME)
    const second = await seedPlayer('Second', HOME)

    const outcomes = await Promise.all([
      returnHiddenStation(services, connection(first.playerId, HIDDEN_AT)),
      returnHiddenStation(services, connection(first.playerId, HIDDEN_AT)),
      returnHiddenStation(services, connection(second.playerId, HIDDEN_AT)),
    ])

    expect(outcomes.filter(Boolean)).toHaveLength(2)
    expect(outcomes[2]).toBe(true)
    const [a, b] = [await positionOf(first), await positionOf(second)]
    if (!a || !b) {
      throw new Error('a station is gone')
    }
    expect(distanceUnits(a, b)).toBeGreaterThanOrEqual(rules.stationSpawnRules.avoidOverlapRadius)
    expect([...(await relocationsOf(first)), ...(await relocationsOf(second))]).toHaveLength(1)
  })

  it('leave an active station where it is', async () => {
    const { services } = await startServer()
    const active = await seedPlayer('Active', { x: 10, y: 10 })

    expect(await returnHiddenStation(services, connection(active.playerId, JUST_BEFORE))).toBe(
      false,
    )
    await recordPlayerConnection(db, connection(active.playerId, JUST_BEFORE))
    expect(await returnHiddenStation(services, connection(active.playerId, HIDDEN_AT))).toBe(false)

    expect(await positionOf(active)).toEqual({ x: 10, y: 10 })
  })

  it('get no guaranteed asteroid while hidden, and ask for one when they come back', async () => {
    await clearTestDatabaseWithIssuingHubs()
    const catalog = testCatalogWithStationScanGuarantee(1)
    const { services } = buildTestServerWithServices({ catalog, clock: createTestClock(HIDDEN_AT) })
    const gone = await seedPlayer('Gone', HOME)

    expect(await topUpAsteroidBelt({ db, catalog }, HIDDEN_AT)).toMatchObject({ guaranteed: 0 })
    await db.delete(asteroid)
    await returnHiddenStation(services, connection(gone.playerId, HIDDEN_AT))

    const events = await db
      .select({ payloadJson: domainEvents.payloadJson, dueAt: domainEvents.dueAt })
      .from(domainEvents)
      .where(eq(domainEvents.eventType, ASTEROID_BELT_TOP_UP_EVENT_TYPE))
    expect(events).toContainEqual({
      payloadJson: { trigger: 'station_returned', station_id: gone.stationId },
      dueAt: HIDDEN_AT,
    })
    expect(await topUpAsteroidBelt({ db, catalog }, HIDDEN_AT)).toMatchObject({ guaranteed: 1 })
  })

  it('stop their wake event while hidden, and catch up on the absence on return', async () => {
    const { app, services, clock } = await startServer()
    const gone = await seedPlayer('Gone', HOME)
    const active = await seedPlayer('Active', { x: 5_000, y: 7_000 }, HIDDEN_AT)
    await db.transaction(async (tx) => {
      await services.stationWakeSchedule.schedule(tx, gone.stationId, HIDDEN_AT.getTime())
      await services.stationWakeSchedule.schedule(tx, active.stationId, HIDDEN_AT.getTime())
    })
    const wakesOf = (station: Player) =>
      db
        .select({ dueAt: domainEvents.dueAt })
        .from(domainEvents)
        .where(
          and(
            eq(domainEvents.stationId, station.stationId),
            eq(domainEvents.eventType, STATION_WAKE_EVENT_TYPE),
          ),
        )
    const simulatedTo = async (station: Player) => {
      const [row] = await db
        .select({ at: stations.lastSimulatedAt })
        .from(stations)
        .where(eq(stations.id, station.stationId))
      return row?.at
    }

    clock.set(HIDDEN_AT)
    await processDueDomainEventsOnce(services)
    expect(await simulatedTo(gone)).toEqual(START)
    expect(await wakesOf(gone)).toEqual([])
    expect(await simulatedTo(active)).toEqual(HIDDEN_AT)

    // The player comes back a month later and only opens the map, which settles nothing.
    const back = new Date(HIDDEN_AT.getTime() + rules.hideStationAfterMs)
    clock.set(back)
    const token = await createSessionForPlayer(services, gone.playerId)
    const cookie = `${services.env.SESSION_COOKIE_NAME}=${encodeSignedSessionCookieValue(token, services.env.SESSION_COOKIE_SECRET)}`
    expect(await namesOnMap(app, cookie)).toContain('Gone')
    expect(await wakesOf(gone)).toEqual([{ dueAt: back }])

    await processDueDomainEventsOnce(services)
    expect(await simulatedTo(gone)).toEqual(back)
  })
})
