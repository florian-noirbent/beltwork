import { apiRoutes, catalogResponseSchema } from '@beltwork/contracts'
import { describe, expect, it } from 'vitest'
import { entityTagOf } from '../http/entity-tag.js'
import { toCatalogResponse } from '../services/catalog.service.js'
import { testGameCatalog } from '../test/testGameConfig.js'
import { buildTestServer } from '../test/testServer.js'
import { CATALOG_CACHE_CONTROL } from './catalog.routes.js'

const url = apiRoutes.catalog.getCatalog.path

describe('GET /v1/catalog', () => {
  it('answers 200 with the catalog, its ETag and Cache-Control, without a session', async () => {
    const app = buildTestServer()

    const response = await app.inject({ method: 'GET', url })

    expect(response.statusCode).toBe(200)
    expect(catalogResponseSchema.parse(response.json())).toEqual(toCatalogResponse(testGameCatalog))
    expect(response.headers.etag).toBe(entityTagOf(response.body))
    expect(response.headers['cache-control']).toBe(CATALOG_CACHE_CONTROL)
  })

  it('answers the same ETag to every request of the process', async () => {
    const app = buildTestServer()

    const first = await app.inject({ method: 'GET', url })
    const second = await app.inject({ method: 'GET', url })

    expect(second.headers.etag).toBe(first.headers.etag)
  })

  it('answers 304 with no body when If-None-Match holds the current ETag', async () => {
    const app = buildTestServer()
    const { headers } = await app.inject({ method: 'GET', url })
    const etag = String(headers.etag)

    for (const ifNoneMatch of [etag, `W/${etag}`, `"stale", ${etag}`, '*']) {
      const response = await app.inject({
        method: 'GET',
        url,
        headers: { 'if-none-match': ifNoneMatch },
      })

      expect(response.statusCode, ifNoneMatch).toBe(304)
      expect(response.body, ifNoneMatch).toBe('')
      expect(response.headers.etag, ifNoneMatch).toBe(etag)
      expect(response.headers['cache-control'], ifNoneMatch).toBe(CATALOG_CACHE_CONTROL)
    }
  })

  it('answers 200 with the body when If-None-Match holds only other tags', async () => {
    const app = buildTestServer()

    const response = await app.inject({
      method: 'GET',
      url,
      headers: { 'if-none-match': '"stale", W/"older"' },
    })

    expect(response.statusCode).toBe(200)
    expect(catalogResponseSchema.safeParse(response.json()).success).toBe(true)
  })

  it('sends the CORS headers of the web origin on the 200 and on the 304', async () => {
    const app = buildTestServer()
    const origin = 'http://web.test'
    const first = await app.inject({ method: 'GET', url, headers: { origin } })

    const revalidated = await app.inject({
      method: 'GET',
      url,
      headers: { origin, 'if-none-match': String(first.headers.etag) },
    })

    expect(revalidated.statusCode).toBe(304)
    for (const response of [first, revalidated]) {
      expect(response.headers['access-control-allow-origin']).toBe(origin)
      expect(response.headers['access-control-allow-credentials']).toBe('true')
    }
  })

  it('answers 304 to a HEAD request whose If-None-Match holds the current ETag', async () => {
    const app = buildTestServer()
    const { headers } = await app.inject({ method: 'GET', url })

    const head = await app.inject({
      method: 'HEAD',
      url,
      headers: { 'if-none-match': String(headers.etag) },
    })

    expect(head.statusCode).toBe(304)
    expect(head.headers.etag).toBe(headers.etag)
  })

  it('answers a HEAD request with the headers of the GET and no body', async () => {
    const app = buildTestServer()
    const get = await app.inject({ method: 'GET', url })

    const head = await app.inject({ method: 'HEAD', url })

    expect(head.statusCode).toBe(200)
    expect(head.body).toBe('')
    expect(head.headers.etag).toBe(get.headers.etag)
  })
})
