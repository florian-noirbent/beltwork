import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseEnv } from '../env-schema.js'
import { createAppMetrics } from '../observability/app-metrics.js'
import { createTestLogger } from '../test/testLogger.js'
import { allowAllChatModerator, createChatModerator } from './chat-moderator.js'

type JevRequest = {
  path: string | undefined
  authorization: string | undefined
  body: { model: string; state: unknown; questions: Record<string, { type: string }> }
}

const TEXT = 'Selling 40 water at Ceres'

let stopJev: (() => Promise<void>) | undefined

/** Starts a stand-in for the API of Jev, which gives each request to `answer`. */
async function startJev(answer: (response: ServerResponse) => void) {
  const requests: JevRequest[] = []
  const server = createServer((request, response) => {
    void readBody(request).then((body) => {
      requests.push({
        path: request.url,
        authorization: request.headers.authorization,
        body: JSON.parse(body) as JevRequest['body'],
      })
      answer(response)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  stopJev = () =>
    new Promise((resolve) => {
      server.close(() => resolve())
      server.closeAllConnections()
    })
  const { port } = server.address() as AddressInfo
  return { requests, url: `http://127.0.0.1:${port}/gateway` }
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of request) {
    chunks.push(chunk as Buffer)
  }
  return Buffer.concat(chunks).toString('utf8')
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
}

/** Answers with these probabilities. */
function probabilities(abuse: number, sexual: number, promotion: number) {
  const noul = (value: number) => ({ type: 'noul', noul: value })
  return (response: ServerResponse) =>
    sendJson(response, 200, {
      model: 'jev-test',
      answers: { abuse: noul(abuse), sexual: noul(sexual), promotion: noul(promotion) },
      usage: { input_tokens: 1, output_tokens: 0 },
    })
}

function createModerator(url: string) {
  const logger = createTestLogger()
  const metrics = createAppMetrics()
  const env = parseEnv({
    CHAT_MODERATION_ENABLED: 'true',
    CHAT_MODERATION_API_KEY: 'test-key',
    CHAT_MODERATION_BASE_URL: url,
    CHAT_MODERATION_MODEL: 'jev-test',
    CHAT_MODERATION_THRESHOLD: '0.7',
  })
  return { moderator: createChatModerator(env, logger, metrics), logger, metrics }
}

describe('createChatModerator', () => {
  afterEach(async () => {
    await stopJev?.()
    stopJev = undefined
  })

  it('checks nothing when the moderation is off', async () => {
    const moderator = createChatModerator(
      parseEnv({ CHAT_MODERATION_ENABLED: 'false' }),
      createTestLogger(),
      createAppMetrics(),
    )
    expect(moderator).toBe(allowAllChatModerator)
    expect(await moderator.review(TEXT)).toBe('allowed')
  })

  it('finds every check unavailable without an API key', async () => {
    const logger = createTestLogger()
    const moderator = createChatModerator(parseEnv({}), logger, createAppMetrics())
    expect(await moderator.review(TEXT)).toBe('unavailable')
    expect(logger.error).toHaveBeenCalledExactlyOnceWith('chat_moderation_key_missing')
  })

  it('sends the text alone to the configured model', async () => {
    const jev = await startJev(probabilities(0.1, 0, 0.69))
    const { moderator, metrics } = createModerator(jev.url)

    expect(await moderator.review(TEXT)).toBe('allowed')

    expect(jev.requests).toHaveLength(1)
    const [request] = jev.requests
    expect(request).toMatchObject({
      path: '/gateway/v1/systemone',
      authorization: 'Bearer test-key',
      body: { model: 'jev-test', state: { message: TEXT } },
    })
    expect(Object.keys(request?.body.questions ?? {})).toEqual(['abuse', 'sexual', 'promotion'])
    expect(await metrics.registry.render()).toContain(
      'beltwork_chat_checks_total{verdict="allowed"} 1',
    )
  })

  it.each([
    ['abuse', probabilities(0.7, 0, 0)],
    ['sexual content', probabilities(0, 0.9, 0)],
    ['promotion', probabilities(0, 0, 1)],
  ])('refuses a message for %s from the threshold on', async (_problem, answer) => {
    const jev = await startJev(answer)
    expect(await createModerator(jev.url).moderator.review(TEXT)).toBe('refused')
  })

  it('tries once more after a failure', async () => {
    let calls = 0
    const jev = await startJev((response) => {
      calls += 1
      if (calls === 1) {
        sendJson(response, 503, { detail: 'busy' })
      } else {
        probabilities(0, 0, 0)(response)
      }
    })
    expect(await createModerator(jev.url).moderator.review(TEXT)).toBe('allowed')
    expect(jev.requests).toHaveLength(2)
  })

  it.each([
    ['an error', (response: ServerResponse) => sendJson(response, 401, { detail: TEXT })],
    [
      'an answer without the probabilities',
      (response: ServerResponse) => sendJson(response, 200, { model: 'jev-test', answers: {} }),
    ],
  ])('finds the check unavailable after %s, and logs no text', async (_case, answer) => {
    const jev = await startJev(answer)
    const { moderator, logger } = createModerator(jev.url)

    expect(await moderator.review(TEXT)).toBe('unavailable')

    expect(logger.error).toHaveBeenCalledExactlyOnceWith(expect.anything(), 'chat_check_failed')
    expect(JSON.stringify(vi.mocked(logger.error).mock.calls)).not.toContain(TEXT)
  })
})
