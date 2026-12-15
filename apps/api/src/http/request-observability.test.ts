import { describe, expect, it } from 'vitest'
import { buildTestServerWithServices } from '../test/testServer.js'
import { REQUEST_ID_HEADER } from './request-observability.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

function testServer() {
  return buildTestServerWithServices({ checkReadiness: async () => {} })
}

describe('request ids', () => {
  it('gives each request a new UUID and sends it back', async () => {
    const { app } = testServer()

    const first = await app.inject({ method: 'GET', url: '/live' })
    const second = await app.inject({ method: 'GET', url: '/live' })

    expect(first.headers[REQUEST_ID_HEADER]).toMatch(UUID)
    expect(second.headers[REQUEST_ID_HEADER]).toMatch(UUID)
    expect(first.headers[REQUEST_ID_HEADER]).not.toBe(second.headers[REQUEST_ID_HEADER])
  })

  it('keeps an acceptable X-Request-Id sent by a client or a proxy', async () => {
    const { app } = testServer()

    const response = await app.inject({
      method: 'GET',
      url: '/live',
      headers: { [REQUEST_ID_HEADER]: 'edge-proxy:7f3a.42_b' },
    })

    expect(response.headers[REQUEST_ID_HEADER]).toBe('edge-proxy:7f3a.42_b')
  })

  it.each([
    ['too long', 'a'.repeat(129)],
    ['with spaces', 'id with spaces'],
    ['with a quote', 'id"injected'],
    ['empty', ''],
  ])('replaces a sent id %s with a new UUID', async (_label, sent) => {
    const { app } = testServer()

    const response = await app.inject({
      method: 'GET',
      url: '/live',
      headers: { [REQUEST_ID_HEADER]: sent },
    })

    expect(response.headers[REQUEST_ID_HEADER]).toMatch(UUID)
  })

  it('sends the id with error responses too', async () => {
    const { app } = testServer()

    const response = await app.inject({ method: 'GET', url: '/no-such-route' })

    expect(response.statusCode).toBe(404)
    expect(response.headers[REQUEST_ID_HEADER]).toMatch(UUID)
  })
})

describe('HTTP metrics', () => {
  it('counts requests by method, route template and status, and records their duration', async () => {
    const { app, services } = testServer()

    await app.inject({ method: 'GET', url: '/live' })
    await app.inject({ method: 'GET', url: '/live' })
    await app.inject({ method: 'GET', url: '/v1/station' })
    await app.inject({ method: 'PATCH', url: '/v1/station/buildings/some-id', payload: {} })
    await app.inject({ method: 'GET', url: '/no-such-route' })

    const { httpRequests, httpRequestDuration } = services.metrics
    expect(httpRequests.get({ method: 'GET', route: '/live', status_code: '200' })).toBe(2)
    expect(httpRequests.get({ method: 'GET', route: '/v1/station', status_code: '401' })).toBe(1)
    expect(
      httpRequests.get({
        method: 'PATCH',
        route: '/v1/station/buildings/:buildingId',
        status_code: '401',
      }),
    ).toBe(1)
    expect(httpRequests.get({ method: 'GET', route: 'unmatched', status_code: '404' })).toBe(1)
    expect(httpRequestDuration.count({ method: 'GET', route: '/live' })).toBe(2)
  })
})
