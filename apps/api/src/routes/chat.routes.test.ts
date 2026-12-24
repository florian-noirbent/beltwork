import {
  apiRoutes,
  chatMessagePostResponseSchema,
  chatMessagesResponseSchema,
  type ChatMessage,
} from '@beltwork/contracts'
import { eq, sql } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChatModerator, ChatVerdict } from '../application/ports/chat-moderator.js'
import { env } from '../config.js'
import { db } from '../db/client.js'
import { chatMessages, chatStandings, domainEvents, players } from '../db/schema.js'
import {
  CHAT_CLEANUP_EVENT_TYPE,
  CHAT_CLEANUP_INTERVAL_MS,
  ensureChatCleanupScheduled,
} from '../services/chat-cleanup.service.js'
import { admitChatAttempt } from '../services/chat-standing.service.js'
import { processDueDomainEventById } from '../services/domain-events.service.js'
import { createTestServices } from '../test/createTestServices.js'
import { openTestEventStream } from '../test/eventStream.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import { createTestClock, TEST_CLOCK_START, type TestClock } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { buildTestServer } from '../test/testServer.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'
const path = apiRoutes.chat.listMessages.path
const DAY_MS = 24 * 60 * 60 * 1000

/** A player signed in as a guest. */
type Chatter = { cookie: string; id: string; name: string }

let app: FastifyInstance
let clock: TestClock

async function startServer(chatModerator?: ChatModerator): Promise<void> {
  await clearTestDatabase()
  clock = createTestClock()
  app = buildTestServer({
    checkReadiness: async () => {},
    clock,
    ...(chatModerator === undefined ? {} : { chatModerator }),
  })
}

async function join(): Promise<Chatter> {
  const started = await app.inject({ method: 'POST', url: apiRoutes.auth.startNow.path })
  const { profile } = apiRoutes.auth.startNow.responses[200].parse(started.json())
  return {
    cookie: getSessionCookiePair(started.headers['set-cookie']),
    id: profile.id,
    name: profile.display_name,
  }
}

function send(chatter: Chatter, body: unknown) {
  return app.inject({
    method: 'POST',
    url: path,
    headers: { cookie: chatter.cookie },
    payload: { body },
  })
}

/** Posts a message that must be accepted. */
async function post(chatter: Chatter, body: string): Promise<ChatMessage> {
  const response = await send(chatter, body)
  expect(response.statusCode).toBe(200)
  return chatMessagePostResponseSchema.parse(response.json()).message
}

async function read(chatter: Chatter, query = '') {
  const response = await app.inject({
    method: 'GET',
    url: `${path}${query}`,
    headers: { cookie: chatter.cookie },
  })
  expect(response.statusCode).toBe(200)
  const page = chatMessagesResponseSchema.parse(response.json())
  return { bodies: page.messages.map(({ body }) => body), ...page }
}

/** The body of a refusal that comes with a ban. */
function refusal(error: 'chat_message_refused' | 'chat_banned', seconds: number) {
  return {
    error,
    details: [{ message: expect.any(String) as string, retry_after_seconds: seconds }],
  }
}

/** Stores messages without the pace limit. */
async function insertMessages(chatter: Chatter, bodies: readonly string[], sentAt = clock.now()) {
  return db
    .insert(chatMessages)
    .values(
      bodies.map((body) => ({ playerId: chatter.id, authorName: chatter.name, body, sentAt })),
    )
    .returning()
}

describe.runIf(runDbTests)('chat routes', () => {
  afterEach(async () => {
    await app.close()
  })

  it('requires a session to read and to post', async () => {
    await startServer()
    for (const method of ['GET', 'POST'] as const) {
      const response = await app.inject({
        method,
        url: path,
        ...(method === 'POST' ? { payload: { body: 'hello' } } : {}),
      })
      expect(response.statusCode).toBe(401)
      expect(response.json()).toEqual({ error: 'unauthorized' })
    }
  })

  it('shows a message to every player, by display name only, and marks it for its author', async () => {
    await startServer()
    const author = await join()
    const reader = await join()

    const message = await post(author, '  Anyone selling\nwater? ')

    expect(message).toEqual({
      id: message.id,
      author_name: author.name,
      body: 'Anyone selling water?',
      sent_at: TEST_CLOCK_START.toISOString(),
      is_own: true,
    })
    expect((await read(author)).messages).toEqual([message])
    expect((await read(reader)).messages).toEqual([{ ...message, is_own: false }])
  })

  it('refuses a message without visible text', async () => {
    await startServer()
    const author = await join()

    const response = await send(author, ' \n ')

    expect(response.statusCode).toBe(400)
    expect(response.json()).toMatchObject({ error: 'invalid_payload' })
    expect((await read(author)).messages).toEqual([])
  })

  it('pages back from the newest messages and forward from the last one read, oldest first', async () => {
    await startServer()
    const reader = await join()
    const rows = await insertMessages(reader, ['1', '2', '3', '4', '5'])
    const id = (body: string) => rows.find((row) => row.body === body)?.id

    expect(await read(reader)).toMatchObject({ bodies: ['1', '2', '3', '4', '5'], has_more: false })
    expect(await read(reader, '?limit=2')).toMatchObject({ bodies: ['4', '5'], has_more: true })
    expect(await read(reader, `?limit=2&before=${id('4')}`)).toMatchObject({
      bodies: ['2', '3'],
      has_more: true,
    })
    expect(await read(reader, `?limit=2&before=${id('2')}`)).toMatchObject({
      bodies: ['1'],
      has_more: false,
    })
    expect(await read(reader, `?limit=2&after=${id('1')}`)).toMatchObject({
      bodies: ['2', '3'],
      has_more: true,
    })
    expect(await read(reader, `?limit=2&after=${id('3')}`)).toMatchObject({
      bodies: ['4', '5'],
      has_more: false,
    })
    expect(await read(reader, `?after=${id('5')}`)).toMatchObject({ bodies: [], has_more: false })
  })

  it('limits the pace of each player, also when the posts come at the same time', async () => {
    await startServer()
    const eager = await join()
    const other = await join()

    const responses = await Promise.all(
      Array.from({ length: env.CHAT_POST_MAX + 2 }, (_, index) => send(eager, `message ${index}`)),
    )

    expect(responses.map(({ statusCode }) => statusCode).sort()).toEqual([
      ...Array.from({ length: env.CHAT_POST_MAX }, () => 200),
      429,
      429,
    ])
    expect((await send(eager, 'more')).json()).toEqual({ error: 'chat_too_fast' })
    await post(other, 'hello')

    clock.advance(env.CHAT_POST_WINDOW_SECONDS * 1000)
    await post(eager, 'back again')
  })

  it('posts a message only when the moderator allows its normalized text', async () => {
    const review = vi.fn<ChatModerator['review']>()
    await startServer({ review })
    const author = await join()

    review.mockResolvedValueOnce('refused')
    const refused = await send(author, ' something\nrude ')
    expect(refused.statusCode).toBe(409)
    expect(refused.json()).toMatchObject({ error: 'chat_message_refused' })
    expect(review).toHaveBeenLastCalledWith('something rude')
    clock.advance(env.CHAT_BAN_BASE_SECONDS * 1000)

    review.mockResolvedValueOnce('unavailable')
    const unchecked = await send(author, 'hello')
    expect(unchecked.statusCode).toBe(503)
    expect(unchecked.json()).toEqual({ error: 'chat_check_unavailable' })
    expect((await read(author)).messages).toEqual([])

    review.mockResolvedValueOnce('allowed')
    await post(author, 'hello')
    expect((await read(author)).bodies).toEqual(['hello'])
  })

  it('counts the messages that were not posted, and checks none over the pace limit', async () => {
    const review = vi.fn<ChatModerator['review']>().mockResolvedValue('unavailable')
    await startServer({ review })
    const eager = await join()

    const responses = await Promise.all(
      Array.from({ length: env.CHAT_POST_MAX + 3 }, () => send(eager, 'hello')),
    )

    expect(responses.filter(({ statusCode }) => statusCode === 503)).toHaveLength(env.CHAT_POST_MAX)
    expect((await send(eager, 'more')).json()).toEqual({ error: 'chat_too_fast' })
    expect(review).toHaveBeenCalledTimes(env.CHAT_POST_MAX)
  })

  it('bans the author of a refused message, twice as long each time, without checking what they send meanwhile', async () => {
    const review = vi.fn<ChatModerator['review']>().mockResolvedValue('refused')
    await startServer({ review })
    const rude = await join()
    const other = await join()
    const base = env.CHAT_BAN_BASE_SECONDS

    for (const seconds of [base, base * 2, base * 4]) {
      expect((await send(rude, 'rude')).json()).toEqual(refusal('chat_message_refused', seconds))
      clock.advance((seconds - 1) * 1000)
      review.mockClear()
      const banned = await send(rude, 'hello')
      expect(banned.statusCode).toBe(409)
      expect(banned.json()).toEqual(refusal('chat_banned', 1))
      expect(review).not.toHaveBeenCalled()
      clock.advance(1000)
    }

    review.mockResolvedValue('allowed')
    await post(rude, 'sorry')
    await post(other, 'hello')
  })

  it('answers unauthorized to a first message that waits for the deletion of its author', async () => {
    await startServer()
    const author = await join()
    const services = createTestServices({ clock })

    const attempt = await db.transaction(async (tx) => {
      await tx.delete(players).where(eq(players.id, author.id))
      const waiting = admitChatAttempt(services, author.id).catch((error: unknown) => error)
      await vi.waitFor(async () => {
        const { rows } = await db.execute(
          sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
        )
        expect(rows).toHaveLength(1)
      })
      return { waiting }
    })

    expect(await attempt.waiting).toMatchObject({ code: 'unauthorized' })
  })

  it('refuses a player who was deleted since the request was authenticated', async () => {
    await startServer()
    const attempt = admitChatAttempt(createTestServices({ clock }), randomUUID())
    await expect(attempt).rejects.toMatchObject({ code: 'unauthorized' })
  })

  it('caps a ban, and starts at the first one again after long enough without a ban', async () => {
    await startServer({ review: () => Promise.resolve('refused') })
    const rude = await join()
    const forgetMs = env.CHAT_BAN_FORGET_DAYS * DAY_MS
    const bannedUntil = new Date(clock.now().getTime() - forgetMs + 1)
    await db.insert(chatStandings).values({ playerId: rude.id, banCount: 5000, bannedUntil })

    const longest = env.CHAT_BAN_MAX_SECONDS
    expect((await send(rude, 'rude')).json()).toEqual(refusal('chat_message_refused', longest))
    clock.advance(longest * 1000 + forgetMs)
    expect((await send(rude, 'rude')).json()).toEqual(
      refusal('chat_message_refused', env.CHAT_BAN_BASE_SECONDS),
    )
  })

  it('bans once for messages refused at the same time, and posts none that was allowed meanwhile', async () => {
    const answers = new Map<string, (verdict: ChatVerdict) => void>()
    await startServer({
      review: (text) => new Promise((resolve) => answers.set(text, resolve)),
    })
    const author = await join()
    const texts = ['rude', 'ruder', 'fine']
    const [first, second, allowed] = texts.map((text) => send(author, text))
    await vi.waitFor(() => expect([...answers.keys()].sort()).toEqual([...texts].sort()))

    answers.get('rude')?.('refused')
    const ban = env.CHAT_BAN_BASE_SECONDS
    expect((await first)?.json()).toEqual(refusal('chat_message_refused', ban))
    answers.get('ruder')?.('refused')
    expect((await second)?.json()).toEqual(refusal('chat_message_refused', ban))
    answers.get('fine')?.('allowed')
    expect((await allowed)?.json()).toEqual(refusal('chat_banned', ban))

    expect((await read(author)).messages).toEqual([])
    expect(await db.select().from(chatStandings)).toMatchObject([{ banCount: 1 }])
  })

  it('keeps the messages of a renamed and of a deleted player under the name they posted with', async () => {
    await startServer()
    const author = await join()
    const reader = await join()
    await post(author, 'before the rename')
    await db.update(players).set({ displayName: 'New Name' }).where(eq(players.id, author.id))
    await post(author, 'after the rename')

    // Logging out deletes a guest.
    await app.inject({
      method: 'POST',
      url: apiRoutes.auth.logout.path,
      headers: { cookie: author.cookie },
    })

    expect(await db.select().from(players).where(eq(players.id, author.id))).toEqual([])
    expect((await read(reader)).messages).toMatchObject([
      { author_name: author.name, body: 'before the rename', is_own: false },
      { author_name: 'New Name', body: 'after the rename', is_own: false },
    ])
  })

  it('sends each message on the live update stream of every player, as the routes answer it', async () => {
    await startServer()
    const author = await join()
    const reader = await join()
    await app.listen({ port: 0, host: '127.0.0.1' })
    const { port } = app.server.address() as AddressInfo
    const origin = `http://127.0.0.1:${port}`
    const streams = {
      author: await openTestEventStream(origin, { cookie: author.cookie }),
      reader: await openTestEventStream(origin, { cookie: reader.cookie }),
    }

    const first = chatMessagePostResponseSchema.parse((await send(author, 'hello')).json())
    const second = chatMessagePostResponseSchema.parse((await send(author, 'anyone?')).json())
    expect([first.previous_id, second.previous_id]).toEqual([null, first.message.id])

    const page = await read(reader)
    await vi.waitFor(() => {
      expect(streams.author.events).toEqual([
        { event: 'chat', data: first },
        { event: 'chat', data: second },
      ])
      expect(streams.reader.events).toEqual([
        { event: 'chat', data: { message: page.messages[0], previous_id: null } },
        { event: 'chat', data: { message: page.messages[1], previous_id: first.message.id } },
      ])
    })
    expect(page.messages.map(({ is_own }) => is_own)).toEqual([false, false])
    streams.author.close()
    streams.reader.close()
  })

  it('deletes the messages older than the retention at the due time of the cleanup, and schedules the next run', async () => {
    await startServer()
    const author = await join()
    const cutoff = TEST_CLOCK_START.getTime() - env.CHAT_MESSAGE_RETENTION_DAYS * DAY_MS
    await insertMessages(author, ['expired'], new Date(cutoff - 1))
    await insertMessages(author, ['at the cutoff'], new Date(cutoff))
    await insertMessages(author, ['recent'])

    const services = createTestServices({ clock })
    expect(await ensureChatCleanupScheduled(services)).toEqual({ cleanupEvent: 'created' })
    expect(await ensureChatCleanupScheduled(services)).toEqual({ cleanupEvent: 'existing' })
    const [event] = await db
      .update(domainEvents)
      .set({ dueAt: TEST_CLOCK_START })
      .where(eq(domainEvents.eventType, CHAT_CLEANUP_EVENT_TYPE))
      .returning({ id: domainEvents.id })
    expect(await processDueDomainEventById(services, event?.id ?? '')).toBe('processed')

    expect((await read(author)).bodies).toEqual(['at the cutoff', 'recent'])
    const events = await db
      .select()
      .from(domainEvents)
      .where(eq(domainEvents.eventType, CHAT_CLEANUP_EVENT_TYPE))
    expect(events).toMatchObject([
      {
        id: event?.id,
        dueAt: new Date(TEST_CLOCK_START.getTime() + CHAT_CLEANUP_INTERVAL_MS),
        processedAt: null,
      },
    ])
  })
})
