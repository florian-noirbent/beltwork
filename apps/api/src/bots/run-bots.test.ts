import type { BotSessionInput } from '@beltwork/bots'
import { Client } from 'pg'
import { describe, expect, it, vi } from 'vitest'
import { AdvisoryLockKey } from '../db/advisory-locks.js'
import { databaseUrl, db, pool } from '../db/client.js'
import { botSessions } from '../db/schema.js'
import { createTestServices } from '../test/createTestServices.js'
import { insertBot, testBotsConfig, testBotsDeps } from '../test/botFixtures.js'
import { createTestLogger } from '../test/testLogger.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { tryToLead } from './leader-lock.js'
import { runBots } from './run-bots.js'

// The population is left alone: the tests insert their own bots.
vi.mock('./population-loop.js', () => ({ reconcilePopulation: () => Promise.resolve() }))

const FAST = { connectionString: databaseUrl, stepIntervalMs: 20, leadRetryMs: 20 }

/** Ends the connection that holds the bots' lock, as a restart of PostgreSQL does. */
async function terminateLeader() {
  const admin = new Client({ connectionString: databaseUrl })
  await admin.connect()
  await admin.query(`
    select pg_terminate_backend(pid) from pg_locks
    where locktype = 'advisory' and objid = ${String(AdvisoryLockKey.botsLeader)} and objsubid = 2 and granted
      and database = (select oid from pg_database where datname = current_database())`)
  await admin.end()
}

/** A bots process that creates no bot and plays until it is stopped. */
function process() {
  const logger = createTestLogger()
  const services = createTestServices({ logger })
  const config = testBotsConfig()
  const runSession = async (input: BotSessionInput) => {
    const goesOn = await input.timer.sleepUntil(input.endsAt)
    return { state: input.state, end: goesOn ? ('completed' as const) : ('interrupted' as const) }
  }
  const stop = runBots(testBotsDeps({ services, config, runSession }), FAST)
  const waitForLog = (message: string) =>
    vi.waitFor(() => expect(logger.info).toHaveBeenCalledWith(message), { timeout: 5000 })
  return { logger, services, stop, waitForLog }
}

describe.runIf(globalThis.process.env.RUN_DB_TESTS === '1')('tryToLead', () => {
  it('gives the lead to one holder at a time', async () => {
    const first = await tryToLead(databaseUrl)
    expect(first).not.toBeNull()
    expect(await tryToLead(databaseUrl)).toBeNull()

    await first?.release()
    const second = await tryToLead(databaseUrl)
    expect(second).not.toBeNull()
    await second?.release()
  })

  it('tells a holder that its connection, and so the lock, is lost', async () => {
    const lease = await tryToLead(databaseUrl)
    expect(lease?.lost.aborted).toBe(false)

    await terminateLeader()

    await vi.waitFor(() => expect(lease?.lost.aborted).toBe(true))
    await lease?.release()
  })
})

describe.runIf(globalThis.process.env.RUN_DB_TESTS === '1')('runBots', () => {
  it('keeps a second process waiting until the first one stops', async () => {
    await clearTestDatabase()
    const first = process()
    await first.waitForLog('bots_leading')
    const second = process()
    await second.waitForLog('bots_waiting_for_lead')
    expect(second.logger.info).not.toHaveBeenCalledWith('bots_leading')

    await first.stop()
    await second.waitForLog('bots_leading')
    await second.stop()
  })

  it('ends its sessions when it is stopped or loses the lead, and leads again', async () => {
    await clearTestDatabase()
    const bots = process()
    await bots.waitForLog('bots_leading')
    const now = bots.services.clock.now()
    await vi.waitFor(() =>
      expect(bots.logger.info).toHaveBeenCalledWith({ count: 0 }, 'bot_sessions_deleted'),
    )
    await insertBot({ createdAt: now, nextSessionAt: now, nextSessionMinutes: 30 })
    await vi.waitFor(async () => expect(await db.$count(botSessions)).toBe(1), { timeout: 5000 })

    await terminateLeader()
    await bots.waitForLog('bots_lead_ended')
    const [session] = await db.select().from(botSessions)
    expect(session.status).toBe('interrupted')
    await vi.waitFor(() =>
      expect(bots.logger.info.mock.calls.filter(([text]) => text === 'bots_leading')).toHaveLength(
        2,
      ),
    )

    await bots.stop()
    const lease = await tryToLead(databaseUrl)
    expect(lease).not.toBeNull()
    await lease?.release()
    expect(pool.waitingCount).toBe(0)
  })
})
