import { apiRoutes } from '@beltwork/contracts'
import { describe, expect, it, vi } from 'vitest'
import { ApiContractError, ApiRequestError } from '../../api/errors'
import {
  buildAuthenticatedSession,
  captureContractErrorLog,
  requestErrorResponse,
  routeResponse,
  unvalidatedJsonResponse,
} from '../../test/fixtures/apiResponses'
import {
  BOOTSTRAP_TIMEOUT_MS,
  BootstrapTimeoutError,
  bootstrapSession,
  linkGoogleAccount,
  logoutSession,
} from './api'

describe('auth api', () => {
  it('returns the parsed session of the bootstrap route', async () => {
    const session = buildAuthenticatedSession({ auth_type: 'local', email: 'pilot@example.com' })
    vi.spyOn(window, 'fetch').mockResolvedValue(
      routeResponse(apiRoutes.auth.sessionBootstrap, 200, session),
    )

    await expect(bootstrapSession()).resolves.toEqual(session)
  })

  it('treats an error status of the bootstrap route as signed out', async () => {
    vi.spyOn(window, 'fetch').mockResolvedValue(
      requestErrorResponse(500, { error: 'internal_error' }),
    )

    await expect(bootstrapSession()).resolves.toEqual({ authenticated: false })
  })

  it('does not take an error status for signed out in a phone app', async () => {
    vi.stubEnv('VITE_NATIVE_APP', 'true')
    vi.spyOn(window, 'fetch').mockResolvedValue(
      requestErrorResponse(500, { error: 'internal_error' }),
    )

    await expect(bootstrapSession()).rejects.toBeInstanceOf(ApiRequestError)
    vi.unstubAllEnvs()
  })

  it('stops waiting for a game server that never answers, in a phone app', async () => {
    vi.stubEnv('VITE_NATIVE_APP', 'true')
    vi.useFakeTimers()
    // As `fetch` does: it rejects with the reason of the abort.
    vi.spyOn(window, 'fetch').mockImplementation(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(init.signal?.reason as Error)
          })
        }),
    )

    const session = bootstrapSession()
    const refusal = expect(session).rejects.toBeInstanceOf(BootstrapTimeoutError)
    await vi.advanceTimersByTimeAsync(BOOTSTRAP_TIMEOUT_MS)

    await refusal
    expect(vi.getTimerCount()).toBe(0)
    vi.useRealTimers()
    vi.unstubAllEnvs()
  })

  it('keeps no timer once the game server has answered, and sets none in a browser', async () => {
    vi.useFakeTimers()
    const session = buildAuthenticatedSession({ auth_type: 'local', email: 'pilot@example.com' })
    vi.spyOn(window, 'fetch').mockImplementation(() =>
      Promise.resolve(routeResponse(apiRoutes.auth.sessionBootstrap, 200, session)),
    )

    await bootstrapSession()
    expect(vi.getTimerCount()).toBe(0)

    vi.stubEnv('VITE_NATIVE_APP', 'true')
    await bootstrapSession()
    expect(vi.getTimerCount()).toBe(0)
    vi.useRealTimers()
    vi.unstubAllEnvs()
  })

  it('throws ApiContractError when the bootstrap body breaks the contract', async () => {
    captureContractErrorLog()
    vi.spyOn(window, 'fetch').mockResolvedValue(
      unvalidatedJsonResponse(200, { authenticated: true, profile: { id: 'p-1' } }),
    )

    await expect(bootstrapSession()).rejects.toBeInstanceOf(ApiContractError)
  })

  it('ignores an error status on logout but not a body that breaks the contract', async () => {
    captureContractErrorLog()
    vi.spyOn(window, 'fetch').mockResolvedValueOnce(
      requestErrorResponse(500, { error: 'internal_error' }),
    )
    await expect(logoutSession()).resolves.toBeUndefined()

    vi.spyOn(window, 'fetch').mockResolvedValueOnce(unvalidatedJsonResponse(200, { ok: false }))
    await expect(logoutSession()).rejects.toBeInstanceOf(ApiContractError)
  })

  it('throws the error code of a rejected Google link', async () => {
    vi.spyOn(window, 'fetch').mockResolvedValue(
      routeResponse(apiRoutes.auth.googleLink, 409, { error: 'google_identity_in_use' }),
    )

    const result = linkGoogleAccount('id-token')

    await expect(result).rejects.toBeInstanceOf(ApiRequestError)
    await expect(result).rejects.toMatchObject({ code: 'google_identity_in_use' })
  })
})
