import { connect } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { createTestLogger } from '../test/testLogger.js'
import { isAuthorizedScrape } from './metrics-auth.js'
import { MetricsRegistry } from './metrics-registry.js'
import { startMetricsServer, type MetricsServer } from './metrics-server.js'

describe('isAuthorizedScrape', () => {
  it('allows every scrape when no token is configured', () => {
    expect(isAuthorizedScrape(undefined, undefined)).toBe(true)
    expect(isAuthorizedScrape('Bearer anything', undefined)).toBe(true)
  })

  it('allows only the configured bearer token', () => {
    expect(isAuthorizedScrape('Bearer secret-token', 'secret-token')).toBe(true)
    expect(isAuthorizedScrape(undefined, 'secret-token')).toBe(false)
    expect(isAuthorizedScrape('Bearer secret', 'secret-token')).toBe(false)
    expect(isAuthorizedScrape('Basic secret-token', 'secret-token')).toBe(false)
    expect(isAuthorizedScrape('secret-token', 'secret-token')).toBe(false)
  })
})

describe('startMetricsServer', () => {
  const servers: MetricsServer[] = []

  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => server.close()))
  })

  async function start(token: string | undefined, registry = new MetricsRegistry()) {
    registry.counter('worker_test_total', 'A test counter.').inc({}, 2)
    const logger = createTestLogger()
    const server = await startMetricsServer({ registry, port: 0, host: '127.0.0.1', token, logger })
    servers.push(server)
    return { url: `http://127.0.0.1:${server.port}`, logger }
  }

  it('serves the registry at /metrics', async () => {
    const { url, logger } = await start(undefined)

    const response = await fetch(`${url}/metrics`)

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/plain; version=0.0.4; charset=utf-8')
    expect(await response.text()).toContain('worker_test_total 2')
    expect(logger.info).toHaveBeenCalledWith(
      { port: expect.any(Number) as number },
      'metrics_server_listening',
    )
  })

  it('answers 401 without the token and 404 elsewhere, in the API envelope', async () => {
    const { url } = await start('scrape-token')

    const missing = await fetch(`${url}/metrics`)
    const right = await fetch(`${url}/metrics`, {
      headers: { authorization: 'Bearer scrape-token' },
    })
    const elsewhere = await fetch(`${url}/other`)
    const wrongMethod = await fetch(`${url}/metrics`, { method: 'POST' })

    expect(missing.status).toBe(401)
    expect(await missing.json()).toEqual({ error: 'unauthorized' })
    expect(right.status).toBe(200)
    expect(elsewhere.status).toBe(404)
    expect(await elsewhere.json()).toEqual({ error: 'not_found' })
    expect(wrongMethod.status).toBe(404)
  })

  it('answers 404 to a request target that is not a URL, and keeps serving', async () => {
    const { url } = await start('scrape-token')
    const { port } = new URL(url)

    // `fetch` normalises its URL, so the raw request line is written to a socket.
    const answer = await new Promise<string>((resolve, reject) => {
      const socket = connect(Number(port), '127.0.0.1', () => {
        socket.write('GET // HTTP/1.1\r\nHost: metrics\r\nConnection: close\r\n\r\n')
      })
      let received = ''
      socket.on('data', (chunk) => (received += String(chunk)))
      socket.on('close', () => resolve(received))
      socket.on('error', reject)
    })
    const next = await fetch(`${url}/metrics?debug=1`, {
      headers: { authorization: 'Bearer scrape-token' },
    })

    expect(answer).toMatch(/^HTTP\/1\.1 404 /)
    expect(answer).toContain('{"error":"not_found"}')
    expect(next.status).toBe(200)
  })

  it('answers 500 and logs when the metrics cannot be rendered', async () => {
    const failure = new Error('render failed')
    const logger = createTestLogger()
    const server = await startMetricsServer({
      registry: { render: () => Promise.reject(failure) },
      port: 0,
      host: '127.0.0.1',
      token: undefined,
      logger,
    })
    servers.push(server)

    const response = await fetch(`http://127.0.0.1:${server.port}/metrics`)

    expect(response.status).toBe(500)
    expect(await response.json()).toEqual({ error: 'internal_error' })
    expect(logger.error).toHaveBeenCalledWith({ err: failure }, 'metrics_render_failed')
  })
})
