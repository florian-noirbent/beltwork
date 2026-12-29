import Fastify from 'fastify'
import { Readable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import {
  EVENT_STREAM_HEADERS,
  formatStreamComment,
  formatStreamEvent,
  formatStreamRetry,
  sendEventStream,
} from './server-sent-events.js'

describe('server-sent event messages', () => {
  it('formats an event as its name and one line of JSON data, ended by a blank line', () => {
    expect(formatStreamEvent('journal', {})).toBe('event: journal\ndata: {}\n\n')
    const message = {
      id: 1,
      author_id: null,
      author_name: 'Ada',
      body: 'line\nbreak',
      sent_at: '2026-03-11T18:00:00.000Z',
      is_own: false,
    }
    const event = formatStreamEvent('chat', { message, previous_id: null })
    expect(event).toContain('"body":"line\\nbreak"')
    expect(event).toMatch(/^event: chat\ndata: [^\n]*\n\n$/)
  })

  it('formats a comment and the retry delay', () => {
    expect(formatStreamComment('heartbeat')).toBe(': heartbeat\n\n')
    expect(formatStreamRetry(5_000)).toBe('retry: 5000\n\n')
  })
})

describe('sendEventStream', () => {
  it('answers 200 with the event stream headers and the body of the stream', async () => {
    const app = Fastify()
    app.get('/events', (_request, reply) =>
      sendEventStream(reply, Readable.from([formatStreamRetry(1_000), formatStreamComment('x')])),
    )

    const response = await app.inject({ method: 'GET', url: '/events' })

    expect(response.statusCode).toBe(200)
    for (const [name, value] of Object.entries(EVENT_STREAM_HEADERS)) {
      expect(response.headers[name]).toBe(value)
    }
    expect(response.body).toBe('retry: 1000\n\n: x\n\n')
    await app.close()
  })
})
