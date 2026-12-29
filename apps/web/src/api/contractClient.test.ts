import { apiRoutes } from '@beltwork/contracts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildJournalEventsResponse,
  buildStationSnapshotResponse,
  captureContractErrorLog,
  fixtureId,
  requestErrorResponse,
  routeResponse,
  unvalidatedJsonResponse,
} from '../test/fixtures/apiResponses'
import { buildObjectivesResponse } from '../test/fixtures/objectiveResponses'
import { callRoute, IDEMPOTENT_RETRY_DELAYS_MS, newIdempotencyKey } from './contractClient'
import { ApiContractError, ApiRequestError, apiErrorCodeOf } from './errors'

/** Answers every request with a fresh copy of one response. */
function answerWith(response: Response) {
  return vi.spyOn(window, 'fetch').mockImplementation(async () => response.clone())
}

async function rejectionOf(call: () => Promise<unknown>): Promise<unknown> {
  try {
    await call()
  } catch (error) {
    return error
  }

  throw new Error('expected the call to throw')
}

describe('newIdempotencyKey', () => {
  it('returns 32 random hexadecimal characters', () => {
    const keys = new Set(Array.from({ length: 20 }, () => newIdempotencyKey()))
    expect(keys.size).toBe(20)
    for (const key of keys) {
      expect(key).toMatch(/^[0-9a-f]{32}$/)
    }
  })
})

describe('callRoute', () => {
  describe('request', () => {
    it('sends a route without input as a bare request with the session cookie', async () => {
      const fetchSpy = answerWith(
        routeResponse(apiRoutes.station.getStation, 200, buildStationSnapshotResponse()),
      )

      await callRoute(apiRoutes.station.getStation)

      const [url, init] = fetchSpy.mock.calls[0] ?? []
      expect(url).toBe('http://localhost:3000/v1/station')
      expect(init?.method).toBe('GET')
      expect(init?.credentials).toBe('include')
      expect(init?.body).toBeUndefined()
      expect(new Headers(init?.headers).has('content-type')).toBe(false)
    })

    it('sends the request to the origin of the web app when VITE_API_URL is empty', async () => {
      vi.stubEnv('VITE_API_URL', '')
      const fetchSpy = answerWith(
        routeResponse(apiRoutes.station.getStation, 200, buildStationSnapshotResponse()),
      )

      await callRoute(apiRoutes.station.getStation)

      expect(fetchSpy.mock.calls[0]?.[0]).toBe('/v1/station')
    })

    it('fills encoded path parameters and sends the body as JSON', async () => {
      const fetchSpy = answerWith(
        routeResponse(apiRoutes.station.updateBuilding, 200, buildStationSnapshotResponse()),
      )

      await callRoute(apiRoutes.station.updateBuilding, {
        params: { buildingId: 'a/b c' },
        body: { action: 'upgrade' },
      })

      const [url, init] = fetchSpy.mock.calls[0] ?? []
      expect(url).toBe('http://localhost:3000/v1/station/buildings/a%2Fb%20c')
      expect(init?.method).toBe('PATCH')
      expect(init?.body).toBe('{"action":"upgrade"}')
      expect(new Headers(init?.headers).get('content-type')).toBe('application/json')
    })

    it('leaves undefined query parameters out of the query string', async () => {
      const fetchSpy = answerWith(
        routeResponse(apiRoutes.journal.listEvents, 200, buildJournalEventsResponse()),
      )

      await callRoute(apiRoutes.journal.listEvents, {
        query: { date_range: '7d', importance: undefined, event_type: 'a,b', cursor: undefined },
      })
      await callRoute(apiRoutes.journal.listEvents, { query: {} })

      expect(fetchSpy.mock.calls[0]?.[0]).toBe(
        'http://localhost:3000/v1/journal/events?date_range=7d&event_type=a%2Cb',
      )
      expect(fetchSpy.mock.calls[1]?.[0]).toBe('http://localhost:3000/v1/journal/events')
    })

    it('sends no Idempotency-Key on a route that is not idempotent', async () => {
      const fetchSpy = answerWith(
        routeResponse(apiRoutes.station.getStation, 200, buildStationSnapshotResponse()),
      )

      await callRoute(apiRoutes.station.getStation)

      const [, init] = fetchSpy.mock.calls[0] ?? []
      expect(new Headers(init?.headers).has('idempotency-key')).toBe(false)
    })

    it('sends a new Idempotency-Key with each call of an idempotent route', async () => {
      const fetchSpy = answerWith(
        routeResponse(apiRoutes.mining.startOperation, 200, buildStationSnapshotResponse()),
      )

      await callRoute(apiRoutes.mining.startOperation, { body: { asteroid_id: fixtureId(1) } })
      await callRoute(apiRoutes.mining.startOperation, { body: { asteroid_id: fixtureId(1) } })

      const keys = fetchSpy.mock.calls.map(([, init]) =>
        new Headers(init?.headers).get('idempotency-key'),
      )
      expect(keys[0]).toMatch(/^[0-9a-f]{32}$/)
      expect(keys[1]).toMatch(/^[0-9a-f]{32}$/)
      expect(keys[1]).not.toBe(keys[0])
    })

    it('sends the idempotency key the caller gives', async () => {
      const fetchSpy = answerWith(
        routeResponse(apiRoutes.station.createBuilding, 200, buildStationSnapshotResponse()),
      )

      await callRoute(apiRoutes.station.createBuilding, {
        body: { building_type: 'storage', slot_index: 2 },
        idempotencyKey: 'build-storage-1',
      })

      const [, init] = fetchSpy.mock.calls[0] ?? []
      expect(new Headers(init?.headers).get('idempotency-key')).toBe('build-storage-1')
    })

    it('types the inputs from the route contract', () => {
      // Compile-time checks only: the calls are never made.
      const typeChecks = () => [
        // @ts-expect-error The route declares a body, so the inputs are required.
        callRoute(apiRoutes.mining.startOperation),
        // @ts-expect-error The body misses `asteroid_id`.
        callRoute(apiRoutes.mining.startOperation, { body: {} }),
        // @ts-expect-error `getStation` declares no path parameter.
        callRoute(apiRoutes.station.getStation, { params: { id: 'x' } }),
        callRoute(apiRoutes.station.updateBuilding, {
          params: { buildingId: 'x' },
          // @ts-expect-error The action is `upgrade` or `cancel`.
          body: { action: 'recall' },
        }),
        // @ts-expect-error `getStation` is not idempotent, so it takes no key.
        callRoute(apiRoutes.station.getStation, { idempotencyKey: 'key' }),
      ]

      expect(typeof typeChecks).toBe('function')
    })
  })

  describe('response', () => {
    it('returns the 200 body parsed with the contract schema', async () => {
      const body = buildStationSnapshotResponse({ mining_rig_capacity: 3 })
      answerWith(routeResponse(apiRoutes.station.getStation, 200, body))

      await expect(callRoute(apiRoutes.station.getStation)).resolves.toEqual(body)
    })

    it('accepts a 200 body with a field that a later version of the API added', async () => {
      const errorLog = captureContractErrorLog()
      const body = buildObjectivesResponse(['send_rig'])
      answerWith(unvalidatedJsonResponse(200, { ...body, added_later: [] }))

      await expect(callRoute(apiRoutes.objective.listObjectives)).resolves.toEqual(body)
      expect(errorLog).not.toHaveBeenCalled()
    })

    it('throws ApiRequestError with the code of an error the route declares', async () => {
      const errorLog = captureContractErrorLog()
      answerWith(routeResponse(apiRoutes.auth.googleLink, 409, { error: 'google_identity_in_use' }))

      const error = await rejectionOf(() =>
        callRoute(apiRoutes.auth.googleLink, { body: { id_token: 'token' } }),
      )

      expect(error).toBeInstanceOf(ApiRequestError)
      expect(error).toMatchObject({
        status: 409,
        code: 'google_identity_in_use',
        body: { error: 'google_identity_in_use' },
      })
      expect(apiErrorCodeOf(error)).toBe('google_identity_in_use')
      // An error the contract declares is an expected outcome: only contract breaks are logged.
      expect(errorLog).not.toHaveBeenCalled()
    })

    it('reads the code of an error that gained a field, when the contract is a union', async () => {
      const errorLog = captureContractErrorLog()
      answerWith(unvalidatedJsonResponse(400, { error: 'invalid_batch_count', added_later: 1 }))

      const error = await rejectionOf(() =>
        callRoute(apiRoutes.production.startProduction, {
          params: { buildingId: fixtureId(1) },
          body: { blueprint_id: 'refine_metal_plates', mode: 'continuous' },
        }),
      )

      expect(apiErrorCodeOf(error)).toBe('invalid_batch_count')
      expect(errorLog).not.toHaveBeenCalled()
    })

    it('throws ApiRequestError for the errors any request can get', async () => {
      // `logout` declares no 404, and `getStation` declares its own 404 (`station_not_found`):
      // both also accept the `not_found` that any request can get.
      for (const route of [apiRoutes.auth.logout, apiRoutes.station.getStation]) {
        answerWith(requestErrorResponse(404, { error: 'not_found' }))

        const error = await rejectionOf(() => callRoute(route))

        expect(error).toBeInstanceOf(ApiRequestError)
        expect(error).toMatchObject({ status: 404, code: 'not_found' })
      }
    })

    it('throws ApiRequestError without a code for a declared body that is not the envelope', async () => {
      answerWith(
        routeResponse(apiRoutes.health.ready, 503, {
          status: 'not_ready',
          reason: 'database_unreachable',
        }),
      )

      const error = await rejectionOf(() => callRoute(apiRoutes.health.ready))

      expect(error).toBeInstanceOf(ApiRequestError)
      expect(error).toMatchObject({ status: 503, code: null })
    })

    it('throws ApiRequestError without a code for a 5xx that no contract declares', async () => {
      answerWith(new Response('<html>Bad gateway</html>', { status: 502 }))

      const error = await rejectionOf(() => callRoute(apiRoutes.station.getStation))

      expect(error).toBeInstanceOf(ApiRequestError)
      expect(error).toMatchObject({ status: 502, code: null, body: null })
      expect(apiErrorCodeOf(error)).toBeNull()
    })

    it('throws ApiContractError when the 200 body breaks its schema', async () => {
      const errorLog = captureContractErrorLog()
      answerWith(
        unvalidatedJsonResponse(200, {
          ...buildStationSnapshotResponse(),
          id: 'station-1',
          mining_rig_capacity: undefined,
        }),
      )

      const error = await rejectionOf(() => callRoute(apiRoutes.station.getStation))

      expect(error).toBeInstanceOf(ApiContractError)
      expect(error).toMatchObject({ status: 200 })
      const issues = (error as ApiContractError).issues.map((issue) => issue.path.join('.'))
      expect(issues).toEqual(expect.arrayContaining(['id', 'mining_rig_capacity']))
      expect((error as ApiContractError).message).toContain('GET /v1/station answered 200')
      expect(errorLog).toHaveBeenCalledExactlyOnceWith(error)
    })

    it('throws ApiContractError when a declared error status carries another body', async () => {
      captureContractErrorLog()
      answerWith(unvalidatedJsonResponse(409, { error: 'slot_occupied' }))

      const error = await rejectionOf(() =>
        callRoute(apiRoutes.auth.googleLink, { body: { id_token: 'token' } }),
      )

      expect(error).toBeInstanceOf(ApiContractError)
      expect(error).toMatchObject({ status: 409 })
    })

    it('throws ApiContractError when the body is not JSON', async () => {
      captureContractErrorLog()
      answerWith(new Response('not json', { status: 200 }))

      const error = await rejectionOf(() => callRoute(apiRoutes.station.getStation))

      expect(error).toBeInstanceOf(ApiContractError)
      expect((error as ApiContractError).issues[0]?.message).toBe('the body is not JSON')
    })

    it('throws ApiContractError for a 304, which has no body, on a route that declares it', async () => {
      const errorLog = captureContractErrorLog()
      answerWith(new Response(null, { status: 304 }))

      const error = await rejectionOf(() => callRoute(apiRoutes.catalog.getCatalog))

      expect(error).toBeInstanceOf(ApiContractError)
      expect(error).toMatchObject({ status: 304 })
      expect((error as ApiContractError).issues[0]?.message).toBe(
        '304 Not Modified has no body: callRoute sends no conditional request',
      )
      expect(errorLog).toHaveBeenCalledExactlyOnceWith(error)
    })

    it('throws ApiContractError for a status below 500 that the contract does not declare', async () => {
      captureContractErrorLog()
      answerWith(unvalidatedJsonResponse(409, { error: 'slot_occupied' }))
      const conflict = await rejectionOf(() => callRoute(apiRoutes.station.getStation))
      answerWith(new Response(null, { status: 204 }))
      const noContent = await rejectionOf(() => callRoute(apiRoutes.station.getStation))

      for (const error of [conflict, noContent]) {
        expect(error).toBeInstanceOf(ApiContractError)
        expect((error as ApiContractError).issues[0]?.message).toMatch(
          /^status \d+ is not declared by the route contract$/,
        )
      }
    })

    it('rejects with the fetch error when the network fails', async () => {
      const networkError = new TypeError('Failed to fetch')
      const fetchSpy = vi.spyOn(window, 'fetch').mockRejectedValue(networkError)

      await expect(callRoute(apiRoutes.station.getStation)).rejects.toBe(networkError)
      // A route that is not idempotent is never sent twice.
      expect(fetchSpy).toHaveBeenCalledTimes(1)
    })
  })

  describe('retries of an idempotent command', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    const launch = () =>
      callRoute(apiRoutes.mining.startOperation, { body: { asteroid_id: fixtureId(1) } })

    /** Lets every retry delay pass while the call runs. */
    async function runWithDelays<T>(call: Promise<T>): Promise<T> {
      for (const delayMs of IDEMPOTENT_RETRY_DELAYS_MS) {
        await vi.advanceTimersByTimeAsync(delayMs)
      }
      return call
    }

    it('sends the request again with the same key after a network failure or a lost answer', async () => {
      vi.useFakeTimers()
      const body = buildStationSnapshotResponse()
      const fetchSpy = vi
        .spyOn(window, 'fetch')
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockResolvedValueOnce(new Response('<html>Gateway timeout</html>', { status: 504 }))
        .mockResolvedValueOnce(routeResponse(apiRoutes.mining.startOperation, 200, body))

      await expect(runWithDelays(launch())).resolves.toEqual(body)

      expect(fetchSpy).toHaveBeenCalledTimes(3)
      const keys = fetchSpy.mock.calls.map(([, init]) =>
        new Headers(init?.headers).get('idempotency-key'),
      )
      expect(new Set(keys).size).toBe(1)
      expect(keys[0]).toMatch(/^[0-9a-f]{32}$/)
    })

    it('gives up after the last delay with the outcome of the last attempt', async () => {
      vi.useFakeTimers()
      const networkError = new TypeError('Failed to fetch')
      const fetchSpy = vi.spyOn(window, 'fetch').mockRejectedValue(networkError)

      const error = await runWithDelays(launch().catch((thrown: unknown) => thrown))

      expect(error).toBe(networkError)

      expect(fetchSpy).toHaveBeenCalledTimes(IDEMPOTENT_RETRY_DELAYS_MS.length + 1)
    })

    it('does not send again an answer the contract declares, even an error', async () => {
      const fetchSpy = answerWith(
        routeResponse(apiRoutes.mining.startOperation, 409, { error: 'no_available_mining_rig' }),
      )

      const error = await rejectionOf(launch)

      expect(error).toMatchObject({ status: 409, code: 'no_available_mining_rig' })
      expect(fetchSpy).toHaveBeenCalledTimes(1)
    })
  })

  it('accepts the ids of the fixtures as entity ids', () => {
    expect(buildStationSnapshotResponse({ id: fixtureId(7) }).id).toBe(
      '00000000-0000-4000-8000-000000000007',
    )
  })
})
