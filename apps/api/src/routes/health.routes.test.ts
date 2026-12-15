import { Writable } from 'node:stream'
import { DrizzleQueryError } from 'drizzle-orm'
import Fastify from 'fastify'
import { describe, expect, it } from 'vitest'
import { env } from '../config.js'
import { NotReadyError } from '../db/readiness.js'
import { registerErrorHandler } from '../http/error-handler.js'
import { requestIdOptions } from '../http/request-observability.js'
import { createTestServices } from '../test/createTestServices.js'
import { buildTestServer, buildTestServerWithServices } from '../test/testServer.js'
import { logSerializers } from '../utils/log-serializers.js'
import { registerApiRoutes } from './index.js'

/**
 * A server whose `METRICS_TOKEN` is set, built from the routes alone since `buildServer` reads the
 * process environment.
 */
function serverWithMetricsToken(token: string) {
  const app = Fastify()
  registerErrorHandler(app)
  registerApiRoutes(app, createTestServices({ env: { ...env, METRICS_TOKEN: token } }))
  return app
}

/**
 * Asks `GET /ready` of a server that logs like the API (same serializers and request ids) into
 * memory, with a readiness check that fails.
 *
 * @returns The response and the `readiness_check_failed` line.
 */
async function readyWithFailure(failure: Error) {
  const lines: Array<Record<string, unknown>> = []
  const stream = new Writable({
    write(chunk: Buffer, _encoding, done) {
      lines.push(JSON.parse(chunk.toString()) as Record<string, unknown>)
      done()
    },
  })
  const app = Fastify({ logger: { stream, serializers: logSerializers }, ...requestIdOptions() })
  registerErrorHandler(app)
  registerApiRoutes(app, createTestServices({ checkReadiness: () => Promise.reject(failure) }))

  const response = await app.inject({
    method: 'GET',
    url: '/ready',
    headers: { 'x-request-id': 'probe-1' },
  })
  const line = lines.find((entry) => entry.msg === 'readiness_check_failed')
  return { response, line, text: JSON.stringify(line) }
}

describe('observability routes', () => {
  it('returns live status', async () => {
    const app = buildTestServer({
      checkReadiness: async () => {},
    })

    const response = await app.inject({
      method: 'GET',
      url: '/live',
    })

    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ status: 'ok' })
  })

  describe('GET /ready', () => {
    it('returns ready when the readiness check passes', async () => {
      const app = buildTestServer({
        checkReadiness: async () => {},
      })

      const response = await app.inject({ method: 'GET', url: '/ready' })

      expect(response.statusCode).toBe(200)
      expect(response.json()).toEqual({ status: 'ready' })
    })

    it.each([
      ['database_unreachable', 'the database did not answer'],
      ['migrations_pending', 'the database lacks migration 0010_next'],
    ] as const)('returns not_ready with the reason %s', async (reason, message) => {
      const app = buildTestServer({
        checkReadiness: () => Promise.reject(new NotReadyError(reason, message)),
      })

      const response = await app.inject({ method: 'GET', url: '/ready' })

      expect(response.statusCode).toBe(503)
      expect(response.json()).toEqual({ status: 'not_ready', reason })
    })

    it('returns not_ready with check_failed when the check throws another error', async () => {
      const app = buildTestServer({
        checkReadiness: () => Promise.reject(new Error('journal unreadable')),
      })

      const response = await app.inject({ method: 'GET', url: '/ready' })

      expect(response.statusCode).toBe(503)
      expect(response.json()).toEqual({ status: 'not_ready', reason: 'check_failed' })
    })

    it('logs a failure as an error with the request id, without the query parameters', async () => {
      const queryError = new DrizzleQueryError(
        'select max(created_at) from drizzle.__drizzle_migrations where tag = $1',
        ['secret-parameter'],
        new Error('connection refused'),
      )

      const { response, line, text } = await readyWithFailure(
        new NotReadyError('database_unreachable', 'the database did not answer', {
          cause: queryError,
        }),
      )

      expect(response.statusCode).toBe(503)
      expect(response.body).not.toContain('connection refused')
      expect(line).toMatchObject({ level: 50, reqId: 'probe-1', reason: 'database_unreachable' })
      expect(text).toContain('connection refused')
      expect(text).not.toContain('secret-parameter')
    })

    it('logs pending migrations as a warning', async () => {
      const { line } = await readyWithFailure(
        new NotReadyError('migrations_pending', 'the database lacks migration 0010_next'),
      )

      expect(line).toMatchObject({ level: 40, reqId: 'probe-1', reason: 'migrations_pending' })
    })
  })

  describe('GET /metrics', () => {
    it('serves the metrics in the Prometheus text format, with the requests counted', async () => {
      const { app } = buildTestServerWithServices({ checkReadiness: async () => {} })
      await app.inject({ method: 'GET', url: '/live' })

      const response = await app.inject({ method: 'GET', url: '/metrics' })

      expect(response.statusCode).toBe(200)
      expect(response.headers['content-type']).toBe('text/plain; version=0.0.4; charset=utf-8')
      expect(response.body).toContain(
        'beltwork_http_requests_total{method="GET",route="/live",status_code="200"} 1',
      )
      expect(response.body).toContain('# TYPE beltwork_domain_event_runs_total counter')
      expect(response.body).toContain('# TYPE process_resident_memory_bytes gauge')
    })

    it('requires METRICS_TOKEN as a bearer token when it is set', async () => {
      const app = serverWithMetricsToken('scrape-token')

      const missing = await app.inject({ method: 'GET', url: '/metrics' })
      const wrong = await app.inject({
        method: 'GET',
        url: '/metrics',
        headers: { authorization: 'Bearer other-token' },
      })
      const right = await app.inject({
        method: 'GET',
        url: '/metrics',
        headers: { authorization: 'Bearer scrape-token' },
      })

      expect(missing.statusCode).toBe(401)
      expect(missing.json()).toEqual({ error: 'unauthorized' })
      expect(wrong.statusCode).toBe(401)
      expect(right.statusCode).toBe(200)
      expect(right.body).toContain('# TYPE beltwork_http_requests_total counter')
    })
  })
})
