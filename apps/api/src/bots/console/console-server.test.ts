import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { db } from '../../db/client.js'
import { botActions, botAiCalls, botPlayers, botSessions } from '../../db/schema.js'
import { insertBot } from '../../test/botFixtures.js'
import { createTestServices } from '../../test/createTestServices.js'
import { useIsolatedTestDatabase } from '../../test/testDatabase.js'
import { startBotsConsole, type BotsConsole } from './console-server.js'

const describeIfDb = process.env.RUN_DB_TESTS === '1' ? describe : describe.skip
const TOKEN = 'console-password-for-tests'
const basic = (password: string) =>
  `Basic ${Buffer.from(`operator:${password}`).toString('base64')}`

describeIfDb('bots console', () => {
  useIsolatedTestDatabase()
  const services = createTestServices()
  const now = services.clock.now()
  let console: BotsConsole
  let playerId: string
  let sessionId: string

  beforeEach(async () => {
    console = await startBotsConsole({ services, port: 0, token: TOKEN, logger: services.logger })
    playerId = await insertBot({ createdAt: now, memory: 'Plan: refine metal' })
    const [session] = await db
      .insert(botSessions)
      .values({ playerId, startedAt: now, plannedEndAt: now })
      .returning({ id: botSessions.id })
    sessionId = session.id
    await db.insert(botAiCalls).values({
      sessionId,
      purpose: 'chat',
      model: 'test/model',
      status: 'ok',
      systemPrompt: 'the game rules',
      prompt: 'chat log: <script>alert(1)</script>',
      responseText: '{"message":null}',
      parsed: { message: null },
      startedAt: now,
      latencyMs: 321,
      memoryBefore: 'old note',
      memoryAfter: 'new note',
    })
    await db.insert(botActions).values({
      sessionId,
      at: now,
      kind: 'launch_rig',
      outcome: 'refused',
      code: 'storage_full',
      reason: 'needs water',
      detail: { asteroid: 'a-1' },
    })
  })
  afterEach(() => console.close())

  const get = (path: string, authorization: string | undefined = basic(TOKEN)) =>
    fetch(`http://127.0.0.1:${String(console.port)}${path}`, {
      headers: authorization === undefined ? {} : { authorization },
    })
  const read = async (path: string) => {
    const response = await get(path)
    expect(response.status).toBe(200)
    return response.text()
  }

  it('shows nothing without the password', async () => {
    for (const path of ['/', '/style.css', '/calls', `/bots/${playerId}`, '/nothing']) {
      const response = await get(path, basic('wrong'))
      expect(response.status).toBe(401)
      expect(response.headers.get('www-authenticate')).toContain('Basic')
      expect(await response.text()).toBe('unauthorized')
    }
    expect((await fetch(`http://127.0.0.1:${String(console.port)}/`)).status).toBe(401)
  })

  it('lists the bots with the calls and actions of the last day', async () => {
    const text = await read('/')
    expect(text).toContain(`/bots/${playerId}`)
    expect(text).toContain('test/model')
    expect(text).toContain('storage_full')
  })

  it('shows the character, the memory and the sessions of a bot', async () => {
    const character = { personality: 'You mumble.', backstory: 'You fixed cranes.' }
    await db.update(botPlayers).set({ character, strategy: { focus: 'components' } })
    const text = await read(`/bots/${playerId}`)
    expect(text).toContain('You mumble.')
    expect(text).toContain('You fixed cranes.')
    expect(text).toContain('Plan: refine metal')
    expect(text).toContain('components')
    expect(text).toContain(`/sessions/${sessionId}`)
  })

  it('shows the prompt, answer, memory change and actions of a session, escaped', async () => {
    const response = await get(`/sessions/${sessionId}`)
    const text = await response.text()
    for (const part of ['the game rules', 'old note', 'new note', 'launch_rig', 'needs water']) {
      expect(text).toContain(part)
    }
    expect(text).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(text).not.toContain('<script>')
    expect(response.headers.get('content-security-policy')).toContain("default-src 'none'")
  })

  it('filters the list of calls', async () => {
    expect(await read('/calls?purpose=chat&status=ok')).toContain('321 ms')
    expect(await read('/calls?purpose=strategy')).not.toContain('321 ms')
  })

  it('answers 404 for what does not exist', async () => {
    expect((await get('/nothing')).status).toBe(404)
    expect((await get('/bots/not-an-id')).status).toBe(404)
    expect((await get(`/sessions/${playerId}`)).status).toBe(404)
  })

  it('serves the metrics', async () => {
    expect(await read('/metrics')).toContain('process_uptime_seconds')
  })
})
