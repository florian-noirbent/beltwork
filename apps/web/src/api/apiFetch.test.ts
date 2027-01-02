import { PLAYER_IDLE_HEADER, SESSION_ENDED, SESSION_TOKEN_HEADER } from '@beltwork/contracts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const storage = vi.hoisted(() => ({
  get: vi.fn<() => Promise<unknown>>(),
  set: vi.fn(async () => undefined),
  remove: vi.fn(async () => true),
  clear: vi.fn(async () => undefined),
}))
vi.mock('@aparajita/capacitor-secure-storage', () => ({
  SecureStorage: storage,
  StorageErrorType: { invalidData: 'invalidData' },
}))

vi.mock('@capacitor/app', () => ({ App: { getInfo: async () => ({ build: '11' }) } }))

const fetchMock = vi.fn<typeof fetch>()

/** Each app start has modules of its own, and so an empty memory. */
async function startApp() {
  vi.resetModules()
  return (await import('./apiFetch')).apiFetch
}

function answer(token?: string): Response {
  return new Response('{}', {
    headers: token === undefined ? {} : { [SESSION_TOKEN_HEADER]: token },
  })
}

function sentAuthorization(call: number): string | null {
  return new Headers(fetchMock.mock.calls[call]?.[1]?.headers).get('authorization')
}

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockReset().mockImplementation(async () => answer())
  storage.get.mockReset().mockResolvedValue(null)
  localStorage.clear()
  vi.clearAllMocks()
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('apiFetch in a browser', () => {
  it('sends the session cookie and never touches a token', async () => {
    fetchMock.mockImplementation(async () => answer('ignored'))
    const apiFetch = await startApp()
    await apiFetch('/v1/station')

    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ credentials: 'include' })
    expect(storage.get).not.toHaveBeenCalled()
    expect(storage.set).not.toHaveBeenCalled()
  })

  it('names the language of the page, for the emails of the API', async () => {
    fetchMock.mockImplementation(async () => answer('ignored'))
    const apiFetch = await startApp()
    await apiFetch('/v1/auth/password-reset/request', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
    })

    const headers = new Headers(fetchMock.mock.calls[0]?.[1]?.headers)
    expect(headers.get('accept-language')).toBe('en')
    expect(headers.get('content-type')).toBe('application/json')
  })
})

describe('apiFetch of a page that nobody uses', () => {
  const sentIdle = (call: number) =>
    new Headers(fetchMock.mock.calls[call]?.[1]?.headers).get(PLAYER_IDLE_HEADER)

  it('says so five minutes after the last input, until the next one', async () => {
    vi.useFakeTimers()
    const apiFetch = await startApp()
    vi.advanceTimersByTime(5 * 60_000)
    await apiFetch('/v1/station')
    vi.advanceTimersByTime(1)
    await apiFetch('/v1/station', { headers: { accept: 'text/plain' } })
    window.dispatchEvent(new Event('keydown'))
    await apiFetch('/v1/station')

    expect([sentIdle(0), sentIdle(1), sentIdle(2)]).toEqual([null, '1', null])
    expect(new Headers(fetchMock.mock.calls[1]?.[1]?.headers).get('accept')).toBe('text/plain')
    vi.useRealTimers()
  })

  it('says so while the tab is hidden, also when it was opened hidden', async () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    const apiFetch = await startApp()
    await apiFetch('/v1/station')
    visibility.mockReturnValue('visible')
    await apiFetch('/v1/station')
    document.dispatchEvent(new Event('visibilitychange'))
    await apiFetch('/v1/station')
    visibility.mockRestore()

    expect([sentIdle(0), sentIdle(1), sentIdle(2)]).toEqual(['1', '1', null])
  })
})

describe('apiFetch in a phone app', () => {
  beforeEach(() => vi.stubEnv('VITE_NATIVE_APP', 'true'))

  it('stores the token of a sign-in and sends it with the next requests', async () => {
    fetchMock.mockImplementationOnce(async () => answer('token-1'))
    const apiFetch = await startApp()
    await apiFetch('/v1/auth/start-now', { method: 'POST' })
    await apiFetch('/v1/station')

    expect(fetchMock.mock.calls.map(([, init]) => init?.credentials)).toEqual(['omit', 'omit'])
    expect(sentAuthorization(0)).toBeNull()
    expect(sentAuthorization(1)).toBe('Bearer token-1')
    expect(storage.set).toHaveBeenCalledExactlyOnceWith('session', 'token-1')
  })

  it('sends the token stored before the app was closed', async () => {
    storage.get.mockResolvedValue('stored')
    const apiFetch = await startApp()
    await Promise.all([apiFetch('/v1/station'), apiFetch('/v1/wallet')])

    expect([sentAuthorization(0), sentAuthorization(1)]).toEqual(['Bearer stored', 'Bearer stored'])
    expect(storage.get).toHaveBeenCalledOnce()
  })

  it('says that nobody uses the page, next to the token', async () => {
    storage.get.mockResolvedValue('stored')
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    const apiFetch = await startApp()
    await apiFetch('/v1/station')
    visibility.mockRestore()

    expect(sentAuthorization(0)).toBe('Bearer stored')
    expect(new Headers(fetchMock.mock.calls[0]?.[1]?.headers).get(PLAYER_IDLE_HEADER)).toBe('1')
  })

  it('forgets the token when the session ends', async () => {
    storage.get.mockResolvedValue('stored')
    fetchMock.mockImplementationOnce(async () => answer(SESSION_ENDED))
    const apiFetch = await startApp()
    await apiFetch('/v1/auth/logout', { method: 'POST' })
    await apiFetch('/v1/session/bootstrap')

    expect(storage.remove).toHaveBeenCalledExactlyOnceWith('session')
    expect(sentAuthorization(1)).toBeNull()
  })

  it('fails while the storage cannot be read, and reads it again for the next request', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    storage.get.mockRejectedValueOnce(new Error('locked')).mockResolvedValue('stored')
    const apiFetch = await startApp()

    await expect(apiFetch('/v1/session/bootstrap')).rejects.toMatchObject({
      name: 'SessionStorageError',
    })
    expect(fetchMock).not.toHaveBeenCalled()
    await apiFetch('/v1/session/bootstrap')
    expect(sentAuthorization(0)).toBe('Bearer stored')
  })

  it('keeps the token in the page when the phone refuses to store it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    storage.set.mockRejectedValueOnce(new Error('no key'))
    fetchMock.mockImplementationOnce(async () => answer('token-1'))
    await (
      await startApp()
    )('/v1/session/start-now', { method: 'POST' })
    fetchMock.mockImplementationOnce(async () => answer('token-2'))
    const apiFetch = await startApp()
    await apiFetch('/v1/session/bootstrap')

    expect(sentAuthorization(1)).toBe('Bearer token-1')
    // The next one is stored where it belongs.
    expect(storage.set).toHaveBeenLastCalledWith('session', 'token-2')
    expect(localStorage).toHaveLength(0)
  })

  it('starts signed out when the stored token is corrupted', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    storage.get.mockRejectedValue(Object.assign(new Error('bad'), { code: 'invalidData' }))
    const apiFetch = await startApp()
    await apiFetch('/v1/session/bootstrap')

    expect(storage.clear).toHaveBeenCalledOnce()
    expect(sentAuthorization(0)).toBeNull()
  })

  it('sends its build number, and asks for an update when the API refuses it', async () => {
    const apiFetch = await startApp()
    const { useIsAppOutdated } = await import('../native/outdatedApp')
    const { act, renderHook } = await import('@testing-library/react')
    const { result } = renderHook(() => useIsAppOutdated())
    await apiFetch('/v1/station')
    expect(result.current).toBe(false)

    fetchMock.mockImplementationOnce(async () => new Response('{}', { status: 426 }))
    await act(() => apiFetch('/v1/station'))

    expect(new Headers(fetchMock.mock.calls[1]?.[1]?.headers).get('x-app-build')).toBe('11')
    expect(result.current).toBe(true)
  })
})
