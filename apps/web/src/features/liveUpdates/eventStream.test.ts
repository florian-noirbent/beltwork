import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../../api/apiFetch'
import {
  FetchEventStream,
  SILENCE_LIMIT_MS,
  STREAM_CLOSED,
  STREAM_CONNECTING,
  STREAM_OPEN,
} from './eventStream'

/** A stream of the API that the test writes to, cut as the test wants. */
function answerWithStream(status = 200) {
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined
  const body = new ReadableStream<Uint8Array>({
    start: (started) => {
      controller = started
    },
  })
  const apiFetch = vi.spyOn(api, 'apiFetch').mockImplementation(async (_path, init) => {
    init?.signal?.addEventListener('abort', () => controller?.error(new Error('aborted')))
    return new Response(body, { status })
  })
  return {
    apiFetch,
    write: async (text: string) => {
      controller?.enqueue(new TextEncoder().encode(text))
      await vi.advanceTimersByTimeAsync(0)
    },
    end: async () => {
      controller?.close()
      await vi.advanceTimersByTimeAsync(0)
    },
  }
}

function openStream() {
  const stream = new FetchEventStream('/v1/stream')
  const seen: Array<[string, unknown]> = []
  for (const name of ['open', 'error', 'journal', 'chat']) {
    stream.addEventListener(name, (event) =>
      seen.push([name, event instanceof MessageEvent ? event.data : undefined]),
    )
  }
  return { stream, seen }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('FetchEventStream', () => {
  it('hands on each event, however the network cuts the text', async () => {
    const server = answerWithStream()
    const { stream, seen } = openStream()
    expect(stream.readyState).toBe(STREAM_CONNECTING)
    await server.write('retry: 5000\n\n: heartbeat\n\nevent: jour')
    expect(stream.readyState).toBe(STREAM_OPEN)
    await server.write('nal\ndata: {}\n\nevent: chat\ndata: {"id":1}\n')
    await server.write('\n')

    expect(seen).toEqual([
      ['open', undefined],
      ['journal', '{}'],
      ['chat', '{"id":1}'],
    ])
  })

  it('closes with an error when the API refuses it or ends it', async () => {
    answerWithStream(401)
    const refused = openStream()
    await vi.advanceTimersByTimeAsync(0)
    expect(refused.seen).toEqual([['error', undefined]])
    expect(refused.stream.readyState).toBe(STREAM_CLOSED)

    const server = answerWithStream()
    const ended = openStream()
    await server.write(': heartbeat\n\n')
    await server.end()
    expect(ended.seen).toEqual([
      ['open', undefined],
      ['error', undefined],
    ])
  })

  it('gives up a stream that went quiet, since a phone changes networks', async () => {
    const server = answerWithStream()
    const { stream, seen } = openStream()
    await vi.advanceTimersByTimeAsync(SILENCE_LIMIT_MS - 1)
    await server.write(': heartbeat\n\n')
    await vi.advanceTimersByTimeAsync(SILENCE_LIMIT_MS - 1)
    expect(stream.readyState).toBe(STREAM_OPEN)
    await vi.advanceTimersByTimeAsync(1)
    expect(seen.at(-1)).toEqual(['error', undefined])
  })

  it('stays silent after it was closed', async () => {
    const server = answerWithStream()
    const { stream, seen } = openStream()
    await server.write(': heartbeat\n\n')
    stream.close()
    await vi.advanceTimersByTimeAsync(SILENCE_LIMIT_MS)
    expect(seen).toEqual([['open', undefined]])
    expect(server.apiFetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true)
  })
})
