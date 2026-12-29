import {
  apiRoutes,
  chatMessagePostResponseSchema,
  chatMessagesResponseSchema,
  type ChatDecision,
  type ChatMessage,
  type ChatReportReason,
} from '@beltwork/contracts'
import { eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import type { Notification } from 'pg'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { env } from '../config.js'
import { db, pool } from '../db/client.js'
import {
  botPlayers,
  chatBlocks,
  chatMessages,
  chatReports,
  chatStandings,
  domainEvents,
} from '../db/schema.js'
import { LIVE_UPDATE_CHANNEL } from '../infra/live-update-channel.js'
import {
  CHAT_CLEANUP_EVENT_TYPE,
  ensureChatCleanupScheduled,
} from '../services/chat-cleanup.service.js'
import { processDueDomainEventById } from '../services/domain-events.service.js'
import { createTestServices } from '../test/createTestServices.js'
import { FakeEmail } from '../test/fakeEmail.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import { createTestClock, type TestClock } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { buildTestServer } from '../test/testServer.js'

const { listMessages, postMessage, blockPlayer, reportMessage } = apiRoutes.chat
const { viewReport, decide } = apiRoutes.chatModeration
const DAY_MS = 24 * 60 * 60 * 1000

type Chatter = { cookie: string; id: string; name: string }

let app: FastifyInstance
let clock: TestClock
let email: FakeEmail

async function join(): Promise<Chatter> {
  const started = await app.inject({ method: 'POST', url: apiRoutes.auth.startNow.path })
  const { profile } = apiRoutes.auth.startNow.responses[200].parse(started.json())
  return {
    cookie: getSessionCookiePair(started.headers['set-cookie']),
    id: profile.id,
    name: profile.display_name,
  }
}

const as = ({ cookie }: Chatter) => ({ headers: { cookie } })

const send = (chatter: Chatter, body: string) =>
  app.inject({ method: 'POST', url: postMessage.path, ...as(chatter), payload: { body } })

async function post(chatter: Chatter, body: string): Promise<ChatMessage> {
  const response = await send(chatter, body)
  expect(response.statusCode).toBe(200)
  return chatMessagePostResponseSchema.parse(response.json()).message
}

async function read(chatter: Chatter) {
  const response = await app.inject({ method: 'GET', url: listMessages.path, ...as(chatter) })
  return chatMessagesResponseSchema.parse(response.json())
}

const setBlock = (method: 'PUT' | 'DELETE', chatter: Chatter, playerId: string) =>
  app.inject({ method, url: blockPlayer.path.replace(':playerId', playerId), ...as(chatter) })

const report = (chatter: Chatter, messageId: number, reason: ChatReportReason = 'abuse') =>
  app.inject({
    method: 'POST',
    url: reportMessage.path.replace(':messageId', String(messageId)),
    ...as(chatter),
    payload: { reason },
  })

function lastToken(): string {
  const token = /\/chat-report#token=(\S+)/.exec(email.sent.at(-1)?.text ?? '')?.[1]
  expect(token).toBeDefined()
  return token ?? ''
}

async function decideWith(token: string, decision: ChatDecision) {
  const payload = { ...decision, token }
  const response = await app.inject({ method: 'POST', url: decide.path, payload })
  expect(response.statusCode).toBe(200)
  return decide.responses[200].parse(response.json())
}

const view = (token: string) =>
  app.inject({ method: 'POST', url: viewReport.path, payload: { token } })

const logout = (chatter: Chatter) =>
  app.inject({ method: 'POST', url: apiRoutes.auth.logout.path, ...as(chatter) })

describe.runIf(process.env.RUN_DB_TESTS === '1')('chat blocks and reports', () => {
  beforeEach(async () => {
    await clearTestDatabase()
    clock = createTestClock()
    email = new FakeEmail()
    app = buildTestServer({ checkReadiness: async () => {}, clock, email })
  })

  afterEach(async () => {
    await app.close()
  })

  it('lists the blocked players to the one who blocked them only, until they are unblocked', async () => {
    const [reader, rude, loud] = [await join(), await join(), await join()]
    await post(rude, 'rude')
    await post(loud, 'LOUD')

    for (const { id } of [rude, rude, loud]) {
      expect((await setBlock('PUT', reader, id)).statusCode).toBe(200)
      clock.advance(1000)
    }
    const blocked = [loud, rude].map(({ id, name }) => ({ player_id: id, display_name: name }))
    expect((await read(reader)).blocked_players).toEqual(blocked)
    expect((await read(rude)).blocked_players).toEqual([])

    for (let i = 0; i < 2; i += 1) {
      const unblocked = await setBlock('DELETE', reader, loud.id)
      expect(unblocked.json()).toEqual({ blocked_players: blocked.slice(1) })
    }
  })

  it('blocks only the author of a message, and never oneself', async () => {
    const [reader, silent] = [await join(), await join()]
    await post(reader, 'hello')
    for (const id of [silent.id, reader.id, randomUUID()]) {
      const response = await setBlock('PUT', reader, id)
      expect(response.statusCode).toBe(404)
      expect(response.json()).toEqual({ error: 'player_not_found' })
    }
  })

  it('keeps a block when the blocked guest leaves, and still allows a new one', async () => {
    const [reader, other, rude] = [await join(), await join(), await join()]
    await post(rude, 'rude')
    await setBlock('PUT', reader, rude.id)
    await logout(rude)

    const page = await read(reader)
    expect(page.messages).toMatchObject([{ author_id: rude.id, is_own: false }])
    expect(page.blocked_players).toEqual([{ player_id: rude.id, display_name: rude.name }])
    expect((await setBlock('PUT', other, rude.id)).statusCode).toBe(200)

    await logout(reader)
    expect(await db.select().from(chatBlocks)).toMatchObject([{ playerId: other.id }])
  })

  it('emails the first report of a message to the publisher, and counts the others behind its link', async () => {
    const [author, first, second] = [await join(), await join(), await join()]
    const message = await post(author, 'something rude')

    expect((await report(first, message.id, 'abuse')).json()).toEqual({ ok: true })
    clock.advance(1000)
    for (const reason of ['spam', 'other'] as const) {
      expect((await report(second, message.id, reason)).statusCode).toBe(200)
    }

    expect(email.sent).toHaveLength(1)
    expect(email.sent[0]).toMatchObject({
      to: email.publisherAddress,
      subject: '[Beltwork] Chat report: Insult, hate or threat',
    })
    expect(email.sent[0]?.text).toContain(`${author.name} wrote on ${message.sent_at}:`)
    expect(email.sent[0]?.text).toContain('> something rude')
    expect(email.sent[0]?.text).toContain(`Reported by: ${first.name}`)
    expect((await view(lastToken())).json()).toEqual({
      message: {
        id: message.id,
        author_name: author.name,
        body: 'something rude',
        sent_at: message.sent_at,
        is_removed: false,
      },
      reasons: ['abuse', 'spam'],
      is_author_deleted: false,
      suspension: null,
    })
    // The database cannot give the link away.
    expect(JSON.stringify(await db.select().from(chatReports))).not.toContain(lastToken())
  })

  it('refuses the report of an own and of an unknown message', async () => {
    const author = await join()
    const message = await post(author, 'hello')
    for (const id of [message.id, message.id + 1]) {
      const response = await report(author, id)
      expect(response.statusCode).toBe(404)
      expect(response.json()).toEqual({ error: 'chat_message_not_found' })
    }
    expect(email.sent).toEqual([])
  })

  it('tells the player when the email was not sent, and sends it when they try again', async () => {
    const [author, reader] = [await join(), await join()]
    const message = await post(author, 'rude')
    email.isDown = true
    const failed = await report(reader, message.id)
    expect(failed.statusCode).toBe(503)
    expect(failed.json()).toEqual({ error: 'email_unavailable' })

    email.isDown = false
    expect((await report(reader, message.id)).statusCode).toBe(200)
    expect((await view(lastToken())).json()).toMatchObject({ reasons: ['abuse'] })
  })

  it('sends one email for simultaneous reports, and tells each of them when it fails', async () => {
    const author = await join()
    const readers = [await join(), await join(), await join()]
    const message = await post(author, 'rude')
    const reportAll = async () =>
      (await Promise.all(readers.map((reader) => report(reader, message.id)))).map(
        ({ statusCode }) => statusCode,
      )

    email.isDown = true
    expect(await reportAll()).toEqual([503, 503, 503])
    email.isDown = false
    expect(await reportAll()).toEqual([200, 200, 200])
    expect(email.sent).toHaveLength(1)
    expect((await view(lastToken())).json()).toMatchObject({ reasons: ['abuse', 'abuse', 'abuse'] })
  })

  it('blocks, reports and suspends a bot like a player', async () => {
    const [bot, reader] = [await join(), await join()]
    await db.insert(botPlayers).values({
      playerId: bot.id,
      profileId: 'casual_miner',
      chats: true,
      createdAt: clock.now(),
    })
    const message = await post(bot, 'rude')

    const blocked = await setBlock('PUT', reader, bot.id)
    expect(blocked.json()).toEqual({
      blocked_players: [{ player_id: bot.id, display_name: bot.name }],
    })
    expect((await report(reader, message.id)).json()).toEqual({ ok: true })
    expect(email.sent[0]?.text).not.toMatch(/\bbot\b/i)
    await decideWith(lastToken(), { action: 'suspend', days: 1 })
    expect((await send(bot, 'hello')).json()).toMatchObject({ error: 'chat_suspended' })
  })

  it('answers 404 for an unknown token, and changes nothing', async () => {
    const [author, reader] = [await join(), await join()]
    await report(reader, (await post(author, 'rude')).id)
    const token = `${lastToken()}x`
    const payload = { token, action: 'remove_message' }
    for (const response of [
      await view(token),
      await app.inject({ method: 'POST', url: decide.path, payload }),
    ]) {
      expect(response.statusCode).toBe(404)
      expect(response.json()).toEqual({ error: 'chat_report_not_found' })
    }
    expect((await read(reader)).messages).toHaveLength(1)
  })

  it('removes the reported message, or all of its author', async () => {
    const [author, reader] = [await join(), await join()]
    await post(author, 'fine')
    const message = await post(author, 'rude')
    await post(reader, 'hey')
    await report(reader, message.id)
    const token = lastToken()
    const bodies = async () => (await read(reader)).messages.map(({ body }) => body)

    const removed = await decideWith(token, { action: 'remove_message' })
    expect(removed).toMatchObject({ message: { is_removed: true, body: 'rude' }, suspension: null })
    expect(await bodies()).toEqual(['fine', 'hey'])
    await decideWith(token, { action: 'remove_all_messages' })
    expect(await bodies()).toEqual(['hey'])
  })

  it('tells every live update stream of a removal', async () => {
    const [author, reader] = [await join(), await join()]
    await report(reader, (await post(author, 'rude')).id)
    const listener = await pool.connect()
    try {
      await listener.query(`LISTEN ${LIVE_UPDATE_CHANNEL}`)
      const notified = once(listener, 'notification')
      await decideWith(lastToken(), { action: 'remove_message' })
      const [notification] = (await notified) as [Notification]
      expect(notification.payload).toContain('chat_removed')
    } finally {
      listener.release(true)
    }
  })

  it('stops the author from posting for some days, or until the publisher lets them again', async () => {
    const [author, reader] = [await join(), await join()]
    await report(reader, (await post(author, 'rude')).id)
    const token = lastToken()
    const until = new Date(clock.now().getTime() + 7 * DAY_MS).toISOString()
    const suspended = (end: string | null) => ({
      error: 'chat_suspended',
      details: [{ message: expect.any(String) as string, until: end }],
    })

    const week = await decideWith(token, { action: 'suspend', days: 7 })
    expect(week).toMatchObject({ suspension: { until }, message: { is_removed: true } })
    const refused = await send(author, 'hello')
    expect(refused.statusCode).toBe(409)
    expect(refused.json()).toEqual(suspended(until))
    await post(reader, 'peace')

    clock.advance(7 * DAY_MS)
    await post(author, 'sorry')
    expect((await view(token)).json()).toMatchObject({ suspension: null })

    await decideWith(token, { action: 'suspend', days: null })
    clock.advance(10 * DAY_MS)
    expect((await send(author, 'hello')).json()).toEqual(suspended(null))
    expect(await decideWith(token, { action: 'lift_suspension' })).toMatchObject({
      suspension: null,
    })
    await post(author, 'thanks')
  })

  it('reports and removes the message of a guest who left, whom nobody can suspend', async () => {
    const [author, reader] = [await join(), await join()]
    const message = await post(author, 'rude')
    await logout(author)
    expect((await report(reader, message.id)).statusCode).toBe(200)

    const decided = await decideWith(lastToken(), { action: 'suspend', days: null })
    expect(decided).toMatchObject({
      is_author_deleted: true,
      suspension: null,
      message: { is_removed: true },
    })
    expect(
      await db.select().from(chatStandings).where(eq(chatStandings.playerId, author.id)),
    ).toEqual([])
  })

  it('deletes the reports about a player with their account, and keeps those they sent', async () => {
    const [author, reader] = [await join(), await join()]
    await report(reader, (await post(author, 'rude')).id)
    await report(author, (await post(reader, 'you too')).id)
    await setBlock('PUT', reader, author.id)

    const deletion = await app.inject({
      method: 'POST',
      url: apiRoutes.auth.deleteAccount.path,
      ...as(author),
      payload: {},
    })
    expect(deletion.statusCode).toBe(200)
    expect(await db.select().from(chatReports)).toMatchObject([
      { reportedPlayerId: reader.id, reporterId: null },
    ])
    expect(await db.select().from(chatMessages)).toMatchObject([{ playerId: reader.id }])
    expect(await db.select().from(chatBlocks)).toEqual([])
  })

  it('deletes old reports in the cleanup, but not those of a player who is still suspended', async () => {
    const [calm, rude, reader] = [await join(), await join(), await join()]
    for (const author of [calm, rude]) {
      await report(reader, (await post(author, 'rude')).id)
    }
    await decideWith(lastToken(), { action: 'suspend', days: null })
    clock.advance(env.CHAT_REPORT_RETENTION_DAYS * DAY_MS + 1)

    const services = createTestServices({ clock })
    await ensureChatCleanupScheduled(services)
    const [event] = await db
      .update(domainEvents)
      .set({ dueAt: clock.now() })
      .where(eq(domainEvents.eventType, CHAT_CLEANUP_EVENT_TYPE))
      .returning({ id: domainEvents.id })
    expect(await processDueDomainEventById(services, event?.id ?? '')).toBe('processed')

    expect(await db.select().from(chatReports)).toMatchObject([{ reportedPlayerId: rude.id }])
  })
})
