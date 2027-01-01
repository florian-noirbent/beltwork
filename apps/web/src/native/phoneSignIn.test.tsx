import { apiRoutes } from '@beltwork/contracts'
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const phone = vi.hoisted(() => ({
  platform: 'ios',
  apple: vi.fn(),
  googleInitialize: vi.fn(),
  google: vi.fn(),
  offerGoogle: vi.fn(),
  closeOffer: vi.fn(),
}))
vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => phone.platform },
  registerPlugin: () => ({ show: phone.offerGoogle, close: phone.closeOffer }),
}))
vi.mock('@capawesome/capacitor-apple-sign-in', () => ({
  AppleSignIn: { signIn: phone.apple },
  SignInScope: { Email: 'EMAIL' },
}))
vi.mock('@capawesome/capacitor-google-sign-in', () => ({
  GoogleSignIn: { initialize: phone.googleInitialize, signIn: phone.google },
}))

import { expectNoAxeViolations } from '../test/axe'
import { buildAuthSession } from '../test/fixtures/authSession'
import type { Profile } from '../types/app'

const CANCELED = Object.assign(new Error('canceled'), { code: 'SIGN_IN_CANCELED' })

/** As the build of the app does with the settings of both providers. */
beforeEach(() => {
  vi.resetAllMocks()
  // The pages choose their buttons when they load.
  vi.resetModules()
  phone.platform = 'ios'
  phone.offerGoogle.mockResolvedValue(undefined)
  phone.closeOffer.mockResolvedValue(undefined)
  vi.stubEnv('VITE_NATIVE_APP', 'true')
  vi.stubEnv('VITE_APP_GOOGLE_CLIENT_ID', 'web-client')
  vi.stubEnv('VITE_APP_GOOGLE_ON_IOS', 'true')
  vi.stubEnv('VITE_APP_APPLE_SIGN_IN', 'true')
})

afterEach(() => vi.unstubAllEnvs())

async function renderLogin(
  onStartNow = async () => undefined as void,
  signInWithGoogle = async () => undefined as void,
) {
  const { LoginPage } = await import('../pages/LoginPage')
  const onGoogleSignIn = vi.fn(signInWithGoogle)
  const onAppleSignIn = vi.fn(async () => undefined)
  const view = render(
    <MemoryRouter>
      <LoginPage
        onSignIn={async () => undefined}
        onStartNow={onStartNow}
        onGoogleSignIn={onGoogleSignIn}
        onAppleSignIn={onAppleSignIn}
      />
    </MemoryRouter>,
  )
  // The buttons load on their own.
  await act(() => vi.dynamicImportSettled())
  return { ...view, onGoogleSignIn, onAppleSignIn }
}

const button = (name: string) => screen.queryByRole('button', { name })

async function press(name: string) {
  await act(async () => fireEvent.click(screen.getByRole('button', { name })))
}

describe('the login page of the phone apps', () => {
  it('signs in with Apple and Google on an iPhone, with no axe violation', async () => {
    phone.apple.mockResolvedValue({ idToken: 'apple-token', authorizationCode: 'code' })
    phone.google.mockResolvedValue({ idToken: 'google-token' })
    const { container, onAppleSignIn, onGoogleSignIn } = await renderLogin()
    await expectNoAxeViolations(container)

    await press('Sign in with Apple')
    expect(onAppleSignIn).toHaveBeenCalledExactlyOnceWith('apple-token')

    await press('Sign in with Google')
    expect(phone.googleInitialize).toHaveBeenCalledWith({ clientId: 'web-client' })
    expect(onGoogleSignIn).toHaveBeenCalledExactlyOnceWith('google-token')
  })

  it('has only Google on Android', async () => {
    phone.platform = 'android'
    vi.stubEnv('VITE_APP_GOOGLE_ON_IOS', 'false')
    await renderLogin()
    expect(button('Sign in with Google')).toBeInTheDocument()
    expect(button('Sign in with Apple')).not.toBeInTheDocument()
  })

  it.each(['ios', 'android'])('has neither before they are set up, on %s', async (platform) => {
    phone.platform = platform
    vi.stubEnv('VITE_APP_GOOGLE_CLIENT_ID', '')
    vi.stubEnv('VITE_APP_GOOGLE_ON_IOS', 'false')
    vi.stubEnv('VITE_APP_APPLE_SIGN_IN', 'false')
    await renderLogin()
    expect(button('Sign in with Google')).not.toBeInTheDocument()
    expect(button('Sign in with Apple')).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('says nothing when the player closes the window, and tells of a failure', async () => {
    phone.apple.mockRejectedValueOnce(CANCELED).mockRejectedValueOnce(new Error('no network'))
    const { onAppleSignIn } = await renderLogin()

    await press('Sign in with Apple')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await press('Sign in with Apple')
    expect(screen.getByRole('alert')).toHaveTextContent('Sign in with Apple is currently')
    expect(onAppleSignIn).not.toHaveBeenCalled()
  })
})

describe("the offer of the phone's Google account", () => {
  beforeEach(() => {
    phone.platform = 'android'
  })

  it('signs in with the account that the player picks, without a press', async () => {
    phone.offerGoogle.mockResolvedValue({ idToken: 'google-token' })
    const { onGoogleSignIn } = await renderLogin()
    expect(phone.offerGoogle).toHaveBeenCalledExactlyOnceWith({ clientId: 'web-client' })
    expect(onGoogleSignIn).toHaveBeenCalledExactlyOnceWith('google-token')
  })

  it('lets no guest start while the account signs in', async () => {
    phone.offerGoogle.mockResolvedValue({ idToken: 'google-token' })
    await renderLogin(undefined, () => new Promise<void>(() => undefined))
    expect(button('Start now')).toBeDisabled()
  })

  it('leaves the page as it is without an account or after a failure', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    phone.offerGoogle.mockRejectedValueOnce(new Error('no Google Play'))
    const { onGoogleSignIn } = await renderLogin()
    expect(logged).toHaveBeenCalledOnce()
    expect(onGoogleSignIn).not.toHaveBeenCalled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Start now' })).toBeEnabled()
  })

  it('comes once for each start of the app', async () => {
    const { unmount } = await renderLogin()
    unmount()
    await renderLogin()
    expect(phone.offerGoogle).toHaveBeenCalledOnce()
  })

  it('does not come after the player signed out', async () => {
    const { useGoogleAccountOfferEnd } = await import('../features/auth/useGoogleAccountOffer')
    renderHook(() => useGoogleAccountOfferEnd(true))
    await act(() => vi.dynamicImportSettled())
    await renderLogin()
    expect(phone.offerGoogle).not.toHaveBeenCalled()
  })

  it('is taken back when the player starts as a guest, and its answer ignored', async () => {
    let pick: (answer: { idToken: string }) => void = () => undefined
    phone.offerGoogle.mockReturnValue(new Promise((resolve) => (pick = resolve)))
    const { onGoogleSignIn } = await renderLogin(() => new Promise<void>(() => undefined))
    await press('Start now')
    expect(phone.closeOffer).toHaveBeenCalledOnce()
    await act(async () => pick({ idToken: 'google-token' }))
    expect(onGoogleSignIn).not.toHaveBeenCalled()
  })

  it.each([
    ['on an iPhone', 'ios', 'web-client'],
    ['before Google is set up', 'android', ''],
  ])('does not come %s', async (_when, platform, clientId) => {
    phone.platform = platform
    vi.stubEnv('VITE_APP_GOOGLE_CLIENT_ID', clientId)
    await renderLogin()
    expect(phone.offerGoogle).not.toHaveBeenCalled()
  })
})

describe('the account in the iPhone app', () => {
  async function renderWith(name: 'save' | 'delete', profile: Partial<Profile> = {}) {
    const { AuthSessionContext: Context } = await import('../features/auth/authSessionContext')
    const session = buildAuthSession(profile)
    const onSaved = vi.fn()
    const { SaveAccountForm } = await import('../components/account/SaveAccountForm')
    const { DeleteAccount } = await import('../components/account/DeleteAccount')
    const { PopupQueueProvider } = await import('../components/popup/PopupQueueProvider')
    render(
      <MemoryRouter>
        <Context.Provider value={session}>
          <PopupQueueProvider>
            {name === 'save' ? <SaveAccountForm onSaved={onSaved} /> : <DeleteAccount />}
          </PopupQueueProvider>
        </Context.Provider>
      </MemoryRouter>,
    )
    await act(() => vi.dynamicImportSettled())
    return { session, onSaved }
  }

  it('saves a guest with an Apple account', async () => {
    phone.apple.mockResolvedValue({ idToken: 'apple-token', authorizationCode: 'code' })
    const { session, onSaved } = await renderWith('save')
    await press('Continue with Apple')
    expect(session.linkCurrentAccountWithApple).toHaveBeenCalledExactlyOnceWith('apple-token')
    expect(onSaved).toHaveBeenCalledOnce()
  })

  it('saves a guest with a Google account on Android', async () => {
    phone.platform = 'android'
    phone.google.mockRejectedValueOnce(CANCELED).mockResolvedValueOnce({ idToken: 'google-token' })
    const { session, onSaved } = await renderWith('save')
    await press('Continue with Google')
    expect(onSaved).not.toHaveBeenCalled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await press('Continue with Google')
    expect(session.linkCurrentAccountWithGoogle).toHaveBeenCalledExactlyOnceWith('google-token')
    expect(onSaved).toHaveBeenCalledOnce()
  })

  it('shows only the email form before both are set up', async () => {
    vi.stubEnv('VITE_APP_GOOGLE_CLIENT_ID', '')
    vi.stubEnv('VITE_APP_APPLE_SIGN_IN', 'false')
    await renderWith('save')
    expect(screen.queryByText(/Google|Apple/)).not.toBeInTheDocument()
  })

  it('sends a new code of Apple with the deletion', async () => {
    phone.apple.mockResolvedValue({ idToken: 'apple-token', authorizationCode: 'code' })
    const { session } = await renderWith('delete', { appleLinked: true })
    await press('Delete account')
    await press('Delete for good')
    await vi.waitFor(() =>
      expect(session.deleteAccount).toHaveBeenCalledExactlyOnceWith({
        apple_authorization_code: 'code',
      }),
    )
  })

  it('deletes nothing when Apple does not confirm, and goes on without it when asked again', async () => {
    phone.apple.mockRejectedValue(CANCELED)
    const { session } = await renderWith('delete', { appleLinked: true })
    await press('Delete account')
    await press('Delete for good')
    expect(await screen.findByRole('alert')).toHaveTextContent('nothing was deleted')
    expect(session.deleteAccount).not.toHaveBeenCalled()

    await press('Delete for good')
    await vi.waitFor(() => expect(session.deleteAccount).toHaveBeenCalledExactlyOnceWith({}))
    expect(phone.apple).toHaveBeenCalledOnce()
  })

  it('asks Apple again after a wrong password, and not after a code that it refused', async () => {
    phone.apple.mockResolvedValue({ idToken: 'apple-token', authorizationCode: 'code' })
    const { session } = await renderWith('delete', { appleLinked: true })
    const { ApiRequestError } = await import('../api/errors')
    const refuse = (code: 'invalid_credentials' | 'invalid_apple_token') =>
      vi
        .mocked(session.deleteAccount)
        .mockRejectedValueOnce(new ApiRequestError(apiRoutes.auth.deleteAccount, 401, code))
    refuse('invalid_credentials')
    refuse('invalid_apple_token')
    await press('Delete account')
    await press('Delete for good')
    expect(await screen.findByText('This password is not right.')).toBeInTheDocument()
    await press('Delete for good')
    expect(await screen.findByText(/Apple did not confirm/)).toBeInTheDocument()
    expect(phone.apple).toHaveBeenCalledTimes(2)

    await press('Delete for good')
    await vi.waitFor(() => expect(session.deleteAccount).toHaveBeenLastCalledWith({}))
    expect(phone.apple).toHaveBeenCalledTimes(2)
  })

  it('does not ask Apple for a player who never used it', async () => {
    const { session } = await renderWith('delete')
    await press('Delete account')
    await press('Delete for good')
    await vi.waitFor(() => expect(session.deleteAccount).toHaveBeenCalledExactlyOnceWith({}))
    expect(phone.apple).not.toHaveBeenCalled()
  })
})
