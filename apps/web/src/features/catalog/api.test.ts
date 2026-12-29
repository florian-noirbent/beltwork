import { apiRoutes } from '@beltwork/contracts'
import { describe, expect, it, vi } from 'vitest'
import { ApiContractError } from '../../api/errors'
import {
  buildCatalogResponse,
  captureContractErrorLog,
  routeResponse,
  unvalidatedJsonResponse,
} from '../../test/fixtures/apiResponses'
import { fetchCatalog } from './api'

describe('catalog api', () => {
  it('requests GET /v1/catalog and builds the catalog from the body', async () => {
    const fetchSpy = vi
      .spyOn(window, 'fetch')
      .mockResolvedValue(routeResponse(apiRoutes.catalog.getCatalog, 200, buildCatalogResponse()))

    const catalog = await fetchCatalog()

    expect(catalog.resources.name('water')).toBe('Water Ice')
    expect(catalog.blueprints.get('refine_metal_plates')?.outputs).toEqual([
      { resourceId: 'metal_plates', amount: 1 },
    ])
    const [url, init] = fetchSpy.mock.calls[0] ?? []
    expect(String(url)).toMatch(/\/v1\/catalog$/)
    expect(init?.method).toBe('GET')
  })

  it('rejects a body that breaks the contract', async () => {
    captureContractErrorLog()
    const response = buildCatalogResponse()
    vi.spyOn(window, 'fetch').mockResolvedValue(
      unvalidatedJsonResponse(200, {
        ...response,
        blueprints: response.blueprints.map((blueprint) => ({ ...blueprint, outputs: undefined })),
      }),
    )

    await expect(fetchCatalog()).rejects.toBeInstanceOf(ApiContractError)
  })
})
