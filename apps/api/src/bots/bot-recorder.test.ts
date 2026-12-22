import type { AiCallRecord } from '@beltwork/bots'
import { describe, expect, it } from 'vitest'
import { db } from '../db/client.js'
import { botActions, botAiCalls, botSessions } from '../db/schema.js'
import { createBotMetrics } from '../observability/bot-metrics.js'
import { MetricsRegistry } from '../observability/metrics-registry.js'
import { insertBot } from '../test/botFixtures.js'
import { createTestServices } from '../test/createTestServices.js'
import { createTestClock } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { createTestLogger } from '../test/testLogger.js'
import { createAiBudget } from './ai-budget.js'
import { createBotRecorder } from './bot-recorder.js'

const DAY_MS = 86_400_000

async function world() {
  await clearTestDatabase()
  const clock = createTestClock()
  const logger = createTestLogger()
  const services = createTestServices({ clock, logger })
  const metrics = createBotMetrics(new MetricsRegistry())
  const now = clock.now()
  const playerId = await insertBot({ createdAt: now })
  const [session] = await db
    .insert(botSessions)
    .values({ playerId, startedAt: now, plannedEndAt: now })
    .returning()
  const recorderOf = (id: string) => createBotRecorder(services, metrics, { id, playerId })
  return { clock, logger, services, metrics, recorder: recorderOf(session.id), recorderOf }
}

function call(change: Partial<AiCallRecord> & { startedAt: number }): AiCallRecord {
  return {
    purpose: 'strategy',
    model: 'test/model',
    status: 'ok',
    system: 'rules',
    prompt: 'secret\0 prompt',
    responseText: '{"a":"\0"}',
    parsed: { a: 'x\0' },
    error: null,
    usage: { inputTokens: 100, cachedInputTokens: 40, outputTokens: 20 },
    latencyMs: 1234.6,
    memoryBefore: 'before',
    memoryAfter: 'after',
    ...change,
  }
}

const UNKNOWN_SESSION = '00000000-0000-4000-8000-000000000000'

describe.runIf(process.env.RUN_DB_TESTS === '1')('createBotRecorder', () => {
  it('stores actions and calls in their order, without the characters PostgreSQL refuses', async () => {
    const { clock, metrics, recorder } = await world()
    const at = clock.now().getTime()
    await recorder.action({
      at,
      kind: 'trade',
      outcome: 'refused',
      code: 'storage_full',
      reason: 'sell surplus',
      detail: { units: 5, note: 'a\0b' },
    })
    await recorder.aiCall(call({ startedAt: at }))
    await recorder.aiCall(call({ startedAt: at, purpose: 'chat', status: 'budget', usage: null }))

    const [action] = await db.select().from(botActions)
    expect(action).toMatchObject({
      at: clock.now(),
      kind: 'trade',
      outcome: 'refused',
      code: 'storage_full',
      detail: { units: 5, note: 'ab' },
    })
    const calls = await db.select().from(botAiCalls).orderBy(botAiCalls.id)
    expect(calls[0]).toMatchObject({
      systemPrompt: 'rules',
      prompt: 'secret prompt',
      responseText: '{"a":""}',
      parsed: { a: 'x' },
      inputTokens: 100,
      latencyMs: 1235,
      memoryAfter: 'after',
    })
    expect(calls[1]).toMatchObject({ status: 'budget', inputTokens: null })
    expect(metrics.actions.get({ kind: 'trade', outcome: 'refused' })).toBe(1)
    expect(metrics.aiTokens.get({ model: 'test/model', kind: 'input' })).toBe(100)
    expect(metrics.aiCalls.get({ purpose: 'chat', model: 'test/model', status: 'budget' })).toBe(1)
  })

  it('logs a failed insert and a failed call without the prompt, and never throws', async () => {
    const { clock, logger, recorderOf } = await world()
    const at = clock.now().getTime()
    const recorder = recorderOf(UNKNOWN_SESSION)

    await recorder.action({ at, kind: 'scan', outcome: 'ok', code: null, reason: '', detail: {} })
    await recorder.aiCall(call({ startedAt: at, status: 'timeout', error: 'too slow' }))

    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ table: 'bot_actions' }),
      'bot_record_failed',
    )
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ table: 'bot_ai_calls' }),
      'bot_record_failed',
    )
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'timeout', model: 'test/model' }),
      'bot_ai_call_failed',
    )
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain('prompt')
  })
})

describe.runIf(process.env.RUN_DB_TESTS === '1')('createAiBudget', () => {
  it('hands out the calls of a UTC day once, also to requests made together', async () => {
    const { clock, services } = await world()
    const take = createAiBudget(services, 3)

    const taken = await Promise.all([take(), take(), take(), take(), take()])
    expect(taken.filter(Boolean)).toHaveLength(3)

    clock.advance(DAY_MS)
    expect(await take()).toBe(true)
  })

  it('counts the calls recorded before a restart, but not those that were never made', async () => {
    const { clock, services, recorder } = await world()
    const at = clock.now().getTime()
    await recorder.aiCall(call({ startedAt: at }))
    await recorder.aiCall(call({ startedAt: at, status: 'error' }))
    await recorder.aiCall(call({ startedAt: at, status: 'budget' }))
    await recorder.aiCall(call({ startedAt: at - DAY_MS }))

    const take = createAiBudget(services, 3)
    expect(await take()).toBe(true)
    expect(await take()).toBe(false)
  })

  it('refuses a call while the calls cannot be counted, and counts again afterwards', async () => {
    const { services, logger } = await world()
    const broken = {
      ...services,
      db: {
        select: () => {
          throw new Error('down')
        },
      } as unknown as typeof services.db,
    }
    const take = createAiBudget(broken, 3)

    expect(await take()).toBe(false)
    expect(logger.error).toHaveBeenCalledWith(expect.anything(), 'bot_ai_budget_unavailable')
    broken.db = services.db
    expect(await take()).toBe(true)
  })
})
