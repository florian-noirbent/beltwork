import { asc, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '../db/client.js'
import { playerConnectionDays, players } from '../db/schema.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { DrizzlePlayerActivity, recordPlayerConnection } from './player-connections.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'
const activity = new DrizzlePlayerActivity()
const THROTTLE_SECONDS = 300
const DAY_MS = 86_400_000

/** A Monday at 00:00 UTC: the week that opens here counts the seven days before it. */
const OPENS_AT = Date.parse('2026-12-14T00:00:00.000Z')

async function insertPlayer(authType: 'guest' | 'local' | 'google' = 'local'): Promise<string> {
  const [row] = await db
    .insert(players)
    .values({ displayName: 'Pilot', authType })
    .returning({ id: players.id })
  if (!row) {
    throw new Error('no player row')
  }
  return row.id
}

function connect(playerId: string, at: string | number): Promise<void> {
  return recordPlayerConnection(db, {
    playerId,
    at: new Date(at),
    throttleSeconds: THROTTLE_SECONDS,
  })
}

async function lastSeenAt(playerId: string): Promise<Date | null> {
  const [row] = await db
    .select({ lastSeenAt: players.lastSeenAt })
    .from(players)
    .where(eq(players.id, playerId))
  return row?.lastSeenAt ?? null
}

async function connectionDays(playerId: string): Promise<string[]> {
  const rows = await db
    .select({ day: playerConnectionDays.day })
    .from(playerConnectionDays)
    .where(eq(playerConnectionDays.playerId, playerId))
    .orderBy(asc(playerConnectionDays.day))
  return rows.map((row) => row.day)
}

function countWeekBefore(opensAt: number): Promise<number> {
  return db.transaction((tx) =>
    activity.countRegisteredPlayerDays(tx, { fromDay: opensAt - 7 * DAY_MS, toDay: opensAt }),
  )
}

describe.runIf(runDbTests)('recordPlayerConnection', () => {
  it('sets last_seen_at and inserts the day row on the first connection', async () => {
    await clearTestDatabase()
    const playerId = await insertPlayer()

    await connect(playerId, '2026-12-10T09:00:00.000Z')

    expect(await lastSeenAt(playerId)).toEqual(new Date('2026-12-10T09:00:00.000Z'))
    expect(await connectionDays(playerId)).toEqual(['2026-12-10'])
  })

  it('writes once for two requests within the throttle, and again after it', async () => {
    await clearTestDatabase()
    const playerId = await insertPlayer()

    await connect(playerId, '2026-12-10T09:00:00.000Z')
    await connect(playerId, '2026-12-10T09:04:59.999Z')
    expect(await lastSeenAt(playerId)).toEqual(new Date('2026-12-10T09:00:00.000Z'))

    await connect(playerId, '2026-12-10T09:05:00.001Z')
    expect(await lastSeenAt(playerId)).toEqual(new Date('2026-12-10T09:05:00.001Z'))
    expect(await connectionDays(playerId)).toEqual(['2026-12-10'])
  })

  it('never moves last_seen_at back when the clock of a request is behind', async () => {
    await clearTestDatabase()
    const playerId = await insertPlayer()

    await connect(playerId, '2026-12-10T09:00:00.000Z')
    await connect(playerId, '2026-12-10T08:00:00.000Z')
    await connect(playerId, '2026-12-09T23:00:00.000Z')

    expect(await lastSeenAt(playerId)).toEqual(new Date('2026-12-10T09:00:00.000Z'))
    expect(await connectionDays(playerId)).toEqual(['2026-12-10'])
  })

  it('leaves one row for many requests on one day', async () => {
    await clearTestDatabase()
    const playerId = await insertPlayer()

    for (let hour = 0; hour < 24; hour += 1) {
      await connect(playerId, Date.parse('2026-12-10T00:00:00.000Z') + hour * 3_600_000)
    }

    expect(await connectionDays(playerId)).toEqual(['2026-12-10'])
    expect(await lastSeenAt(playerId)).toEqual(new Date('2026-12-10T23:00:00.000Z'))
  })

  it('leaves two rows for a request just before and one just after 00:00 UTC, also inside the throttle', async () => {
    await clearTestDatabase()
    const playerId = await insertPlayer()

    await connect(playerId, '2026-12-10T23:59:59.000Z')
    await connect(playerId, '2026-12-11T00:00:01.000Z')

    expect(await connectionDays(playerId)).toEqual(['2026-12-10', '2026-12-11'])
    expect(await lastSeenAt(playerId)).toEqual(new Date('2026-12-11T00:00:01.000Z'))
  })

  it('records a guest like everyone else, and writes nothing for an unknown player', async () => {
    await clearTestDatabase()
    const guestId = await insertPlayer('guest')

    await connect(guestId, '2026-12-10T09:00:00.000Z')
    await connect('00000000-0000-4000-8000-000000000000', '2026-12-10T09:00:00.000Z')

    expect(await connectionDays(guestId)).toEqual(['2026-12-10'])
    expect(await db.select().from(playerConnectionDays)).toHaveLength(1)
  })

  it('records one row when two requests of one player run at once', async () => {
    await clearTestDatabase()
    const playerId = await insertPlayer()

    await Promise.all([
      connect(playerId, '2026-12-10T09:00:00.000Z'),
      connect(playerId, '2026-12-10T09:00:00.500Z'),
    ])

    expect(await connectionDays(playerId)).toEqual(['2026-12-10'])
  })
})

describe.runIf(runDbTests)('DrizzlePlayerActivity.countRegisteredPlayerDays', () => {
  it('counts the seven UTC days before the week and no day outside them', async () => {
    await clearTestDatabase()
    const playerId = await insertPlayer()

    // The last instant before the range, the first and the last instant of it, and the opening.
    await connect(playerId, OPENS_AT - 7 * DAY_MS - 1)
    await connect(playerId, OPENS_AT - 7 * DAY_MS)
    await connect(playerId, OPENS_AT - 1)
    await connect(playerId, OPENS_AT)

    expect(await connectionDays(playerId)).toEqual([
      '2026-12-06',
      '2026-12-07',
      '2026-12-13',
      '2026-12-14',
    ])
    expect(await countWeekBefore(OPENS_AT)).toBe(2)
  })

  it('counts a player who connected on all seven days seven times and one who connected on the last day once, although both have the same last_seen_at', async () => {
    await clearTestDatabase()
    const daily = await insertPlayer()
    const sundayOnly = await insertPlayer()
    const lastConnection = OPENS_AT - 3_600_000

    for (let day = 7; day >= 1; day -= 1) {
      await connect(daily, OPENS_AT - day * DAY_MS + 12 * 3_600_000)
    }
    await connect(daily, lastConnection)
    await connect(sundayOnly, lastConnection)

    expect(await lastSeenAt(daily)).toEqual(await lastSeenAt(sundayOnly))
    expect(await connectionDays(daily)).toHaveLength(7)
    expect(await countWeekBefore(OPENS_AT)).toBe(8)
  })

  it('ignores guests, and counts the earlier days of a guest once the guest has registered', async () => {
    await clearTestDatabase()
    const guestId = await insertPlayer('guest')
    await connect(guestId, OPENS_AT - 3 * DAY_MS)
    await connect(guestId, OPENS_AT - 2 * DAY_MS)

    expect(await countWeekBefore(OPENS_AT)).toBe(0)

    await db.update(players).set({ authType: 'local' }).where(eq(players.id, guestId))
    expect(await countWeekBefore(OPENS_AT)).toBe(2)
  })
})
