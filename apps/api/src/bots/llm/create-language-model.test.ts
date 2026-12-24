import type { LanguageModel, LanguageModelRequest } from '@beltwork/bots'
import { describe, expect, it } from 'vitest'
import { createLanguageModel, type LanguageModelEnv } from './create-language-model.js'

const KEY = 'secret-test-key'

const request: LanguageModelRequest = {
  purpose: 'strategy',
  system: 'The rules.',
  prompt: 'The station.',
  schema: { type: 'object', properties: {}, required: [], additionalProperties: false },
}

/** Answers every request alike and keeps what was sent. */
function fakeFetch(answer: () => Response | Promise<Response>) {
  const sent: { url: string; headers: Headers; body: Record<string, unknown> }[] = []
  const fetch: typeof globalThis.fetch = async (input, init) => {
    sent.push({
      url: input instanceof Request ? input.url : String(input),
      headers: new Headers(init?.headers),
      body: JSON.parse(init?.body as string) as Record<string, unknown>,
    })
    return answer()
  }
  return { fetch, sent }
}

/** A JSON answer. The header stops the SDK from retrying, so that no test waits. */
function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'x-should-retry': 'false' },
  })
}

function modelWith(env: Partial<LanguageModelEnv>, fetch: typeof globalThis.fetch): LanguageModel {
  const model = createLanguageModel(
    {
      BOTS_LLM_PROVIDER: 'anthropic',
      BOTS_LLM_MODEL: 'small-model',
      BOTS_LLM_API_KEY: KEY,
      BOTS_LLM_TIMEOUT_MS: 1000,
      ...env,
    },
    fetch,
  )
  if (model === null) {
    throw new Error('no model')
  }
  return model
}

const timeOut = () => Promise.reject(new DOMException('timed out', 'TimeoutError'))

describe('createLanguageModel', () => {
  it('answers null without a model', () => {
    expect(
      createLanguageModel({
        BOTS_LLM_PROVIDER: 'anthropic',
        BOTS_LLM_MODEL: undefined,
        BOTS_LLM_BASE_URL: undefined,
        BOTS_LLM_API_KEY: undefined,
        BOTS_LLM_REASONING_EFFORT: undefined,
        BOTS_LLM_TIMEOUT_MS: 1000,
      }),
    ).toBeNull()
  })

  it('refuses an OpenAI-compatible model without an endpoint', () => {
    expect(() => modelWith({ BOTS_LLM_PROVIDER: 'openai_compatible' }, globalThis.fetch)).toThrow(
      'BOTS_LLM_BASE_URL',
    )
  })
})

describe('the Anthropic adapter', () => {
  const message = (change: Record<string, unknown> = {}) => ({
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'small-model',
    content: [
      { type: 'thinking', thinking: '', signature: 's' },
      { type: 'text', text: '{"plan":"mine"}' },
    ],
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: {
      input_tokens: 100,
      output_tokens: 20,
      cache_read_input_tokens: 2000,
      cache_creation_input_tokens: 30,
    },
    ...change,
  })

  it('sends a cached system prompt, low effort and the schema, and no sampling parameter', async () => {
    const { fetch, sent } = fakeFetch(() => json(message()))
    const model = modelWith({ BOTS_LLM_BASE_URL: 'https://models.test' }, fetch)

    expect(model.name).toBe('anthropic/small-model')
    expect(await model.complete(request)).toEqual({
      kind: 'answer',
      text: '{"plan":"mine"}',
      usage: { inputTokens: 2130, cachedInputTokens: 2000, outputTokens: 20 },
    })
    expect(sent[0].url).toBe('https://models.test/v1/messages')
    expect(sent[0].headers.get('authorization')).toBe(`Bearer ${KEY}`)
    expect(sent[0].body).toEqual({
      model: 'small-model',
      max_tokens: 8000,
      system: [{ type: 'text', text: 'The rules.', cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: 'The station.' }],
      output_config: { effort: 'low', format: { type: 'json_schema', schema: request.schema } },
    })
  })

  it.each([
    ['refusal', 'refused'],
    ['max_tokens', 'truncated'],
    ['model_context_window_exceeded', 'truncated'],
    ['schema_enforcement_failed', 'error'],
  ])('answers a failure with its usage when the model stops at %s', async (stop, reason) => {
    const { fetch } = fakeFetch(() => json(message({ stop_reason: stop })))

    expect(await modelWith({}, fetch).complete(request)).toMatchObject({
      kind: 'failure',
      reason,
      usage: { outputTokens: 20 },
    })
  })

  it.each([
    [429, 'rate_limited'],
    [400, 'error'],
    [500, 'error'],
  ])('answers a failure for HTTP %i', async (status, reason) => {
    const { fetch } = fakeFetch(() =>
      json({ type: 'error', error: { type: 'some_error', message: `bad ${KEY}` } }, status),
    )
    const result = await modelWith({}, fetch).complete(request)

    expect(result).toMatchObject({ kind: 'failure', reason, usage: null })
    expect(JSON.stringify(result)).not.toContain(KEY)
  })

  it('answers a timeout', async () => {
    // The request never ends by itself, so the SDK's own timeout ends it.
    const fetch: typeof globalThis.fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('aborted', 'AbortError'))
        })
      })
    const model = modelWith({ BOTS_LLM_TIMEOUT_MS: 5 }, fetch)

    expect(await model.complete(request)).toMatchObject({ kind: 'failure', reason: 'timeout' })
  }, 15_000)
})

describe('the OpenAI-compatible adapter', () => {
  const env = {
    BOTS_LLM_PROVIDER: 'openai_compatible',
    BOTS_LLM_BASE_URL: 'http://localhost:11434/v1/',
  } as const
  const completion = (choice: Record<string, unknown> = {}) => ({
    choices: [{ finish_reason: 'stop', message: { content: '{"plan":"mine"}' }, ...choice }],
    usage: {
      prompt_tokens: 90,
      completion_tokens: 10,
      prompt_tokens_details: { cached_tokens: 5 },
    },
  })

  it('sends the two parts of the prompt and the schema to the chat completions of the endpoint', async () => {
    const { fetch, sent } = fakeFetch(() => json(completion()))
    const model = modelWith(env, fetch)

    expect(model.name).toBe('openai_compatible/small-model')
    expect(await model.complete(request)).toEqual({
      kind: 'answer',
      text: '{"plan":"mine"}',
      usage: { inputTokens: 90, cachedInputTokens: 5, outputTokens: 10 },
    })
    expect(sent[0].url).toBe('http://localhost:11434/v1/chat/completions')
    expect(sent[0].headers.get('authorization')).toBe(`Bearer ${KEY}`)
    expect(sent[0].body).toEqual({
      model: 'small-model',
      messages: [
        { role: 'system', content: 'The rules.' },
        { role: 'user', content: 'The station.' },
      ],
      response_format: {
        type: 'json_schema',
        json_schema: { name: 'bot_strategy', strict: true, schema: request.schema },
      },
    })
  })

  it('sends the reasoning effort when one is set', async () => {
    const { fetch, sent } = fakeFetch(() => json(completion()))
    await modelWith({ ...env, BOTS_LLM_REASONING_EFFORT: 'low' }, fetch).complete(request)
    expect(sent[0].body.reasoning_effort).toBe('low')
  })

  it('sends no authorization without a key, and accepts an answer without usage', async () => {
    const { fetch, sent } = fakeFetch(() => json({ choices: [{ message: { content: 'x' } }] }))
    const result = await modelWith({ ...env, BOTS_LLM_API_KEY: undefined }, fetch).complete(request)

    expect(sent[0].headers.has('authorization')).toBe(false)
    expect(result).toEqual({
      kind: 'answer',
      text: 'x',
      usage: { inputTokens: null, cachedInputTokens: null, outputTokens: null },
    })
  })

  it.each([
    ['a refusal', () => json(completion({ message: { refusal: 'no' } })), 'refused'],
    ['a filtered answer', () => json(completion({ finish_reason: 'content_filter' })), 'refused'],
    ['a cut answer', () => json(completion({ finish_reason: 'length' })), 'truncated'],
    ['another body', () => json({ hello: 1 }), 'error'],
    ['a body that is no JSON', () => new Response('<html>'), 'error'],
    ['HTTP 429', () => json({}, 429), 'rate_limited'],
    ['HTTP 500', () => json({ error: KEY }, 500), 'error'],
    ['a lost connection', () => Promise.reject(new Error('ECONNREFUSED')), 'error'],
    ['a timeout', timeOut, 'timeout'],
  ])('answers a failure for %s', async (_name, answer, reason) => {
    const result = await modelWith(env, fakeFetch(answer).fetch).complete(request)

    expect(result).toMatchObject({ kind: 'failure', reason })
    expect(JSON.stringify(result)).not.toContain(KEY)
  })
})
