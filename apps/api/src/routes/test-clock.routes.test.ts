import { advanceTestClockResponseSchema, testRoutes } from '@beltwork/contracts'
import Fastify, { type FastifyInstance } from 'fastify'
import { describe, expect, it } from 'vitest'
import { createOffsetClock } from '../clock.js'
import { registerErrorHandler } from '../http/error-handler.js'
import { createTestServices } from '../test/createTestServices.js'
import { createTestClock, TEST_CLOCK_START } from '../test/testClock.js'
import { buildTestServer } from '../test/testServer.js'
import { registerApiRoutes } from './index.js'

const { method, path } = testRoutes.advanceClock

/** A server of every route whose services carry a test clock, as with `TEST_CLOCK_ENABLED`. */
function serverWithTestClock() {
  const testClock = createOffsetClock(createTestClock())
  const services = createTestServices({ clock: testClock, testClock })
  const app = Fastify()
  registerErrorHandler(app)
  registerApiRoutes(app, services)
  return { app, services }
}

function advance(app: FastifyInstance, body: object) {
  return app.inject({ method, url: path, payload: body })
}

describe('POST /v1/test/clock/advance', () => {
  describe('without TEST_CLOCK_ENABLED', () => {
    it('is not served by the API, whose environment leaves the flag off', async () => {
      const app = buildTestServer()

      const response = await advance(app, { seconds: 60 })

      expect(response.statusCode).toBe(404)
    })

    it('is not registered for services without a test clock', async () => {
      const app = Fastify()
      registerErrorHandler(app)
      registerApiRoutes(app, createTestServices())

      const response = await advance(app, { seconds: 60 })

      expect(response.statusCode).toBe(404)
    })
  })

  describe('with a test clock', () => {
    it('moves the clock every service reads and answers with the new time', async () => {
      const { app, services } = serverWithTestClock()

      const response = await advance(app, { seconds: 3_600 })

      expect(response.statusCode).toBe(200)
      const body = advanceTestClockResponseSchema.parse(response.json())
      const expected = new Date(TEST_CLOCK_START.getTime() + 3_600_000)
      expect(body).toEqual({ now: expected.toISOString(), offset_seconds: 3_600 })
      expect(services.clock.now()).toEqual(expected)
    })

    it('adds the advances up', async () => {
      const { app, services } = serverWithTestClock()

      await advance(app, { seconds: 60 })
      const response = await advance(app, { seconds: 90 })

      expect(response.json()).toEqual({
        now: new Date(TEST_CLOCK_START.getTime() + 150_000).toISOString(),
        offset_seconds: 150,
      })
      expect(services.testClock?.offsetMs()).toBe(150_000)
    })

    it.each([
      ['zero seconds', { seconds: 0 }],
      ['a negative advance', { seconds: -60 }],
      ['a fraction of a second', { seconds: 1.5 }],
      ['more than a week', { seconds: 7 * 24 * 60 * 60 + 1 }],
      ['a missing amount', {}],
      ['an unknown field', { seconds: 60, ms: 1 }],
    ])('refuses %s with invalid_payload and keeps the clock', async (_name, body) => {
      const { app, services } = serverWithTestClock()

      const response = await advance(app, body)

      expect(response.statusCode).toBe(400)
      expect(testRoutes.advanceClock.responses[400].parse(response.json()).error).toBe(
        'invalid_payload',
      )
      expect(services.clock.now()).toEqual(TEST_CLOCK_START)
    })
  })
})
