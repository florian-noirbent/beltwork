import { PLAYER_IDLE_HEADER } from '@beltwork/contracts'
import { eq, sql } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { db } from '../db/client.js'
import {
  analyticsPlayerMilestones,
  analyticsPlayers,
  analyticsSessions,
  botPlayers,
  domainEvents,
  playerJournalEntries,
  players,
  purchases,
  stations,
} from '../db/schema.js'
import { recordPlayerActivity } from '../infra/analytics-activity.js'
import { captureAnalytics } from '../infra/analytics-capture.js'
import { finishConstruction, startBuyer, type Buyer } from '../test/buyerFixtures.js'
import { insertBuilding } from '../test/stationFixtures.js'
import { TEST_CLOCK_START } from '../test/testClock.js'
import { insertCommittedTradeTrip, insertTestHub } from '../test/tradeTripFixtures.js'
import {
  ANALYTICS_CAPTURE_EVENT_TYPE,
  ANALYTICS_CAPTURE_INTERVAL_MS,
  analyticsMilestonesOf,
  captureDeletedPlayer,
  ensureAnalyticsCaptureScheduled,
} from './analytics.service.js'
import { processDueDomainEventById } from './domain-events.service.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'
const MINUTE_MS = 60_000
const DAY_MS = 24 * 60 * MINUTE_MS

/** A guest created at the start of the test clock, whose first request is still to come. */
async function startGuest(options: Parameters<typeof startBuyer>[0] = {}): Promise<Buyer> {
  const guest = await startBuyer({ isGuest: true, hasTradeDock: false, ...options })
  await db
    .update(players)
    .set({ createdAt: TEST_CLOCK_START })
    .where(eq(players.id, guest.playerId))
  // Reading the station id was a request.
  await db.delete(analyticsSessions)
  await db.delete(analyticsPlayers)
  return guest
}

async function play(buyer: Buyer, headers: Record<string, string> = {}): Promise<void> {
  const response = await buyer.app.inject({
    method: 'POST',
    url: '/v1/presence',
    headers: { cookie: buyer.cookie, ...headers },
  })
  expect(response.statusCode).toBe(200)
}

function buy(buyer: Buyer, isTest = false) {
  return db.insert(purchases).values({
    playerId: buyer.playerId,
    productId: 'pack',
    productName: 'Pack',
    credits: 1,
    resources: [],
    amountCents: 300,
    currency: 'usd',
    status: 'paid',
    isTest,
    createdAt: buyer.clock.now(),
    expiresAt: buyer.clock.now(),
    paidAt: buyer.clock.now(),
  })
}

function capture(buyer: Buyer): Promise<void> {
  return db.transaction((tx) =>
    captureAnalytics(tx, {
      at: buyer.clock.now(),
      milestones: analyticsMilestonesOf(buyer.services.catalog),
    }),
  )
}

/** The rows of a view of the `analytics` schema. */
async function view(name: string, columns: string, where = 'true') {
  const result = await db.execute(
    sql.raw(`select ${columns} from analytics.${name} where ${where}`),
  )
  return result.rows
}

describe.runIf(runDbTests)('play sessions', () => {
  it('last as long as the player is there, and a longer pause starts a new one', async () => {
    const guest = await startGuest()
    for (let minute = 0; minute <= 10; minute += 1) {
      await play(guest)
      guest.clock.advance(MINUTE_MS)
    }
    guest.clock.advance(60 * MINUTE_MS)
    await play(guest)

    expect(await view('sessions', 'minutes, session_number, platform, status')).toEqual([
      { minutes: '10.0', session_number: '1', platform: 'web_desktop', status: 'guest' },
      { minutes: '0.0', session_number: '2', platform: 'web_desktop', status: 'guest' },
    ])
  })

  it('go on after a short pause, and are separate on each platform', async () => {
    const guest = await startGuest()
    await play(guest)
    guest.clock.advance(20 * MINUTE_MS)
    await play(guest)
    guest.clock.advance(MINUTE_MS)
    await play(guest, { 'user-agent': 'Android Mobile' })

    expect(await view('sessions', 'minutes, platform')).toEqual([
      { minutes: '20.0', platform: 'web_desktop' },
      { minutes: '0.0', platform: 'web_phone' },
    ])
  })

  it('come from one of several requests at once', async () => {
    const guest = await startGuest()

    await Promise.all(Array.from({ length: 5 }, () => play(guest)))

    expect(await db.select().from(analyticsSessions)).toHaveLength(1)
  })

  it('leave out the requests of a page that nobody uses', async () => {
    const guest = await startGuest()

    await guest.app.inject({
      method: 'GET',
      url: '/v1/station',
      headers: { cookie: guest.cookie, [PLAYER_IDLE_HEADER]: '1' },
    })

    expect(await db.select().from(analyticsSessions)).toEqual([])
  })

  it('do not fail the request when they cannot be recorded', async () => {
    const guest = await startGuest()
    const transaction = vi
      .spyOn(guest.services.db, 'transaction')
      .mockRejectedValueOnce(new Error('no connection'))

    await play(guest)

    expect(transaction).toHaveBeenCalledOnce()
    expect(await db.select().from(analyticsSessions)).toEqual([])
    transaction.mockRestore()
  })

  it('carry the status of the player: guest, registered, paid once, subscribed', async () => {
    const guest = await startGuest()
    const statusAfter = async (change: () => Promise<unknown>) => {
      await change()
      guest.clock.advance(MINUTE_MS)
      await play(guest)
      const [session] = await db.select().from(analyticsSessions)
      return session.status
    }
    const setVip = (vipUntil: Date | null) =>
      db.update(stations).set({ vipUntil }).where(eq(stations.id, guest.stationId))

    expect(await statusAfter(async () => {})).toBe('guest')
    expect(
      await statusAfter(() =>
        db.update(players).set({ authType: 'local' }).where(eq(players.id, guest.playerId)),
      ),
    ).toBe('registered')
    expect(await statusAfter(() => buy(guest, true))).toBe('registered')
    expect(await statusAfter(() => buy(guest))).toBe('paid_once')
    expect(await statusAfter(() => setVip(new Date(guest.clock.now().getTime() + DAY_MS)))).toBe(
      'subscribed',
    )
    expect(await statusAfter(() => setVip(null))).toBe('paid_once')

    await capture(guest)
    const [player] = await db.select().from(analyticsPlayers)
    expect(player.registeredAt).toEqual(new Date(TEST_CLOCK_START.getTime() + 2 * MINUTE_MS))
    expect(player.firstPaidAt).not.toBeNull()
    expect(await view('purchases', 'product, amount, status')).toEqual([
      { product: 'pack', amount: '3.00', status: 'paid' },
    ])
  })
})

describe.runIf(runDbTests)('the capture of the analytics', () => {
  it('runs every hour', async () => {
    const guest = await startGuest()
    await play(guest)
    await ensureAnalyticsCaptureScheduled(guest.services)
    const [event] = await db
      .update(domainEvents)
      .set({ dueAt: TEST_CLOCK_START })
      .where(eq(domainEvents.eventType, ANALYTICS_CAPTURE_EVENT_TYPE))
      .returning({ id: domainEvents.id })

    expect(await processDueDomainEventById(guest.services, event.id)).toBe('processed')

    const [next] = await db.select().from(domainEvents).where(eq(domainEvents.id, event.id))
    expect(next.dueAt).toEqual(new Date(TEST_CLOCK_START.getTime() + ANALYTICS_CAPTURE_INTERVAL_MS))
    expect(await view('milestones', 'count(*)::int as milestones')).toEqual([{ milestones: 23 }])
  })

  it('runs again at the next start after it failed for good', async () => {
    const guest = await startGuest()
    expect(await ensureAnalyticsCaptureScheduled(guest.services)).toEqual({
      captureEvent: 'created',
    })
    const captureEvent = eq(domainEvents.eventType, ANALYTICS_CAPTURE_EVENT_TYPE)
    await db
      .update(domainEvents)
      .set({ attempts: 5, failedAt: guest.clock.now() })
      .where(captureEvent)

    expect(await ensureAnalyticsCaptureScheduled(guest.services)).toEqual({
      captureEvent: 'restarted',
    })

    expect(await db.select().from(domainEvents).where(captureEvent)).toMatchObject([
      { attempts: 0, failedAt: null },
    ])
    expect(await ensureAnalyticsCaptureScheduled(guest.services)).toEqual({
      captureEvent: 'existing',
    })
  })

  it('reads only the new part of the journal, and all of it for a new milestone', async () => {
    const guest = await startGuest()
    await play(guest)
    await finishConstruction(guest, 'life_support')
    await capture(guest)
    guest.clock.advance(8 * DAY_MS)
    await play(guest)
    await capture(guest)
    // Shows what the next runs read.
    await db.delete(analyticsPlayerMilestones)
    guest.clock.advance(8 * DAY_MS)
    await play(guest)
    await capture(guest)
    expect(await db.select().from(analyticsPlayerMilestones)).toEqual([])

    await db.execute(sql`delete from analytics_milestones where milestone = 'build_life_support'`)
    await capture(guest)

    expect(await db.select().from(analyticsPlayerMilestones)).toMatchObject([
      { milestone: 'build_life_support' },
    ])
  })

  it('dates a milestone from the journal, in elapsed time and in time played', async () => {
    const guest = await startGuest()
    await play(guest)
    guest.clock.advance(5 * MINUTE_MS)
    await play(guest)
    guest.clock.advance(60 * MINUTE_MS)
    await play(guest)
    guest.clock.advance(2 * MINUTE_MS)
    await play(guest)
    await finishConstruction(guest, 'life_support')

    await capture(guest)
    // A later entry of the same kind changes nothing.
    guest.clock.advance(MINUTE_MS)
    await finishConstruction(guest, 'life_support')
    await capture(guest)

    expect(
      await view('milestones', 'milestone, step, minutes_since_start, play_minutes', 'reached'),
    ).toEqual([
      {
        milestone: 'build_life_support',
        step: 2,
        minutes_since_start: '67.0',
        play_minutes: '7.0',
      },
    ])
    expect(await view('players', 'last_step, last_milestone, play_minutes, sessions')).toEqual([
      { last_step: 2, last_milestone: 'Build Life Support', play_minutes: '7.0', sessions: '2' },
    ])
  })

  it('keeps the progress at the end of each day with play', async () => {
    const guest = await startGuest()
    await play(guest)
    await capture(guest)
    const setNetWorth = (credits: number) =>
      db.execute(
        sql`update station_net_worth set credits = ${credits}, inventory_credits = 0,
          freighter_cargo_credits = 0, buildings_credits = 0, net_worth = ${credits}`,
      )
    await setNetWorth(500)
    await capture(guest)
    // The day after, before the player comes back.
    guest.clock.advance(DAY_MS)
    await setNetWorth(700)
    await capture(guest)
    expect(await view('player_days', 'net_worth')).toEqual([{ net_worth: '500' }])

    await play(guest)
    await capture(guest)

    expect(
      await view(
        'player_days',
        'account_age_days, sessions, net_worth, credits',
        'true order by day',
      ),
    ).toEqual([
      { account_age_days: 0, sessions: '1', net_worth: '500', credits: '500' },
      { account_age_days: 1, sessions: '1', net_worth: '700', credits: '700' },
    ])
  })

  it('keeps who traded what, on which platform', async () => {
    const guest = await startGuest()
    await play(guest, { 'user-agent': 'iPhone Mobile' })
    const hubId = await insertTestHub()
    await insertCommittedTradeTrip({
      playerId: guest.playerId,
      stationId: guest.stationId,
      hubId,
      launchedAt: guest.clock.now().getTime(),
      legMs: MINUTE_MS,
      lines: [
        { resourceId: 'ice', side: 'sale', quantity: 10, totalCredits: 25, commissionCredits: 1 },
      ],
    })

    await capture(guest)
    await capture(guest)

    expect(
      await view('trades', 'hub, resource, side, quantity, credits, credits_per_unit, platform'),
    ).toEqual([
      {
        hub: hubId,
        resource: 'ice',
        side: 'sale',
        quantity: '10',
        credits: '25',
        credits_per_unit: '2.50',
        platform: 'web_phone',
      },
    ])
  })

  it('tells the bots apart', async () => {
    const guest = await startGuest()
    await play(guest)
    expect(await view('players', 'is_bot')).toEqual([{ is_bot: false }])

    await db.insert(botPlayers).values({
      playerId: guest.playerId,
      profileId: 'hauler',
      chats: false,
      createdAt: guest.clock.now(),
    })

    for (const name of ['players', 'sessions', 'player_days']) {
      expect(await view(name, 'is_bot')).toEqual([{ is_bot: true }])
    }
  })

  it('tells who came back after how many days', async () => {
    const guest = await startGuest()
    await play(guest)
    guest.clock.advance(3 * DAY_MS)
    await play(guest)

    expect(
      await view(
        'retention',
        'day_number, returned_on_day, returned_on_or_after',
        'day_number in (1, 3, 4) order by day_number',
      ),
    ).toEqual([
      { day_number: 1, returned_on_day: false, returned_on_or_after: true },
      { day_number: 3, returned_on_day: true, returned_on_or_after: true },
      { day_number: 4, returned_on_day: false, returned_on_or_after: false },
    ])
  })
})

describe.runIf(runDbTests)('the retention', () => {
  it('leaves out a session that only runs past midnight', async () => {
    const guest = await startGuest()
    const [{ midnight }] = await db
      .select({
        midnight: sql`date_trunc('day', created_at, 'UTC') + interval '1 day'`.mapWith(
          players.createdAt,
        ),
      })
      .from(players)
      .where(eq(players.id, guest.playerId))
    guest.clock.advance(midnight.getTime() - guest.clock.now().getTime() - 5 * MINUTE_MS)
    await play(guest)
    guest.clock.advance(10 * MINUTE_MS)
    await play(guest)

    expect(
      await view('retention', 'returned_on_day, returned_on_or_after', 'day_number = 1'),
    ).toEqual([{ returned_on_day: false, returned_on_or_after: false }])
    expect(await view('player_days', 'play_minutes', 'true order by day')).toEqual([
      { play_minutes: '5.0' },
      { play_minutes: '5.0' },
    ])
  })

  it('has the status from before each day', async () => {
    const guest = await startGuest()
    await play(guest)
    guest.clock.advance(2 * DAY_MS)
    await db.update(players).set({ authType: 'local' }).where(eq(players.id, guest.playerId))
    await play(guest)

    expect(
      await view(
        'retention',
        'day_number, status, returned_on_day',
        'day_number <= 3 order by day_number',
      ),
    ).toEqual([
      { day_number: 1, status: 'guest', returned_on_day: false },
      { day_number: 2, status: 'guest', returned_on_day: true },
      { day_number: 3, status: 'registered', returned_on_day: false },
    ])
    expect(await view('players', 'last_status')).toEqual([{ last_status: 'registered' }])
  })
})

describe.runIf(runDbTests)('the analytics of a deleted player', () => {
  it('keep the purchases by day, without the time that leads to the payment', async () => {
    const guest = await startGuest()
    await play(guest)
    guest.clock.advance(MINUTE_MS)
    await buy(guest)
    await buy(guest, true)
    await capture(guest)
    const before = await view('purchases', '*')

    await guest.app.inject({
      method: 'POST',
      url: '/v1/session/logout',
      headers: { cookie: guest.cookie },
    })

    expect(before).toHaveLength(1)
    expect(await view('purchases', '*')).toEqual(before)
    const [player] = await db.select().from(analyticsPlayers)
    expect(player.playerId).toBeNull()
    expect(player.firstPaidAt?.toISOString()).toMatch(/T00:00:00.000Z$/)
  })

  it('get no second player from a request during the deletion', async () => {
    const guest = await startGuest()
    await play(guest)
    guest.clock.advance(MINUTE_MS)
    let request: Promise<void> | undefined

    await db.transaction(async (tx) => {
      await captureDeletedPlayer(guest.services, tx, guest.playerId)
      request = recordPlayerActivity(db, {
        playerId: guest.playerId,
        at: guest.clock.now(),
        platform: 'web_desktop',
      })
      // Long enough for the request to reach the lock.
      await new Promise((resolve) => setTimeout(resolve, 200))
      await tx.delete(players).where(eq(players.id, guest.playerId))
    })
    await request

    expect(await db.select().from(analyticsPlayers)).toMatchObject([{ playerId: null }])
  })

  it('stay, without the link to the player, when a guest signs out', async () => {
    const guest = await startGuest()
    await play(guest)
    await finishConstruction(guest, 'life_support')
    await insertBuilding(guest.stationId, 'storage', 1, 3)

    const response = await guest.app.inject({
      method: 'POST',
      url: '/v1/session/logout',
      headers: { cookie: guest.cookie },
    })

    expect(response.statusCode).toBe(200)
    expect(await db.select().from(players)).toEqual([])
    expect(await db.select().from(analyticsPlayers)).toMatchObject([
      { playerId: null, deletedAt: TEST_CLOCK_START },
    ])
    expect(await view('player_days', 'sessions, building_levels')).toEqual([
      { sessions: '1', building_levels: 3 },
    ])
    // The hourly run fills the list of milestones, and changes nothing of the player.
    await capture(guest)
    expect(await view('milestones', 'milestone', 'reached')).toEqual([
      { milestone: 'build_life_support' },
    ])
    expect(await view('players', 'last_milestone')).toEqual([
      { last_milestone: 'Build Life Support' },
    ])
  })

  it('never keep the player from being deleted', async () => {
    const guest = await startGuest()
    await play(guest)
    await finishConstruction(guest, 'life_support')
    const { catalog } = guest.services
    const { objectives } = catalog.config
    // PostgreSQL refuses a milestone without an id.
    const [, buildLifeSupport] = objectives.objectives
    guest.services.catalog = {
      ...catalog,
      config: {
        ...catalog.config,
        objectives: { ...objectives, objectives: [{ ...buildLifeSupport, id: null as never }] },
      },
    }

    await guest.app.inject({
      method: 'POST',
      url: '/v1/session/logout',
      headers: { cookie: guest.cookie },
    })
    guest.services.catalog = catalog

    expect(await db.select().from(players)).toEqual([])
    expect(await db.select().from(playerJournalEntries)).toEqual([])
    expect(await db.select().from(analyticsPlayers)).toMatchObject([{ playerId: guest.playerId }])
    // The next hourly run cuts the link.
    await capture(guest)
    expect(await db.select().from(analyticsPlayers)).toMatchObject([{ playerId: null }])
  })
})
