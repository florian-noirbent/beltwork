import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildAuthSession } from '../../test/fixtures/authSession'

const apple = { init: vi.fn(), signIn: vi.fn() }
const answer = { authorization: { id_token: 'apple-token', code: 'code', state: '' } }

const scripts = () =>
  [...document.head.querySelectorAll('script')].filter(({ src }) => src.includes('apple'))

/** What the browser does with Apple's script. */
async function finishScript(event: 'load' | 'error') {
  if (event === 'load') {
    vi.stubGlobal('AppleID', { auth: apple })
  }
  await act(async () => scripts().forEach((script) => fireEvent(script, new Event(event))))
}

beforeEach(() => {
  vi.resetAllMocks()
  // The script is loaded once for each page load.
  vi.resetModules()
  vi.stubEnv('VITE_APPLE_CLIENT_ID', 'web-client')
  apple.signIn.mockResolvedValue(answer)
})

afterEach(() => {
  scripts().forEach((script) => script.remove())
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

async function press(name: string) {
  await act(async () => fireEvent.click(screen.getByRole('button', { name })))
}

describe('Sign in with Apple on the website', () => {
  async function renderSignIn() {
    const { AppleSignIn } = await import('./appleSignIn')
    const onSignIn = vi.fn(async () => undefined)
    render(<AppleSignIn onSignIn={onSignIn} />)
    return onSignIn
  }

  it('shows nothing and loads nothing without a client id', async () => {
    vi.stubEnv('VITE_APPLE_CLIENT_ID', '')
    await renderSignIn()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(scripts()).toHaveLength(0)
  })

  it('opens the window of Apple and gives its token', async () => {
    const onSignIn = await renderSignIn()
    await finishScript('load')
    await press('Sign in with Apple')
    expect(apple.init).toHaveBeenCalledExactlyOnceWith({
      clientId: 'web-client',
      scope: 'email',
      redirectURI: `${window.location.origin}/login`,
      usePopup: true,
    })
    expect(onSignIn).toHaveBeenCalledExactlyOnceWith('apple-token')
  })

  it.each(['popup_closed_by_user', 'user_cancelled_authorize'])(
    'says nothing after %s',
    async (error) => {
      apple.signIn.mockRejectedValue({ error })
      const onSignIn = await renderSignIn()
      await finishScript('load')
      await press('Sign in with Apple')
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(onSignIn).not.toHaveBeenCalled()
    },
  )

  it('tells of a blocked window', async () => {
    apple.signIn.mockRejectedValue({ error: 'popup_blocked_by_browser' })
    await renderSignIn()
    await finishScript('load')
    await press('Sign in with Apple')
    expect(screen.getByRole('alert')).toHaveTextContent('Sign in with Apple is currently')
  })

  it('loads the script again when it failed before', async () => {
    const onSignIn = await renderSignIn()
    await finishScript('error')
    expect(scripts()).toHaveLength(0)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    await press('Sign in with Apple')
    await finishScript('load')
    expect(onSignIn).toHaveBeenCalledExactlyOnceWith('apple-token')
  })
})

describe('the account on the website', () => {
  async function renderAccount(name: 'link' | 'delete') {
    const { AuthSessionContext } = await import('./authSessionContext')
    const { LinkApple } = await import('./appleSignIn')
    const { DeleteAccount } = await import('../../components/account/DeleteAccount')
    const { PopupQueueProvider } = await import('../../components/popup/PopupQueueProvider')
    const session = buildAuthSession({ appleLinked: name === 'delete' })
    const onLinked = vi.fn()
    render(
      <MemoryRouter>
        <AuthSessionContext.Provider value={session}>
          <PopupQueueProvider>
            {name === 'link' ? (
              <LinkApple heading="Apple" onLinked={onLinked} />
            ) : (
              <DeleteAccount />
            )}
          </PopupQueueProvider>
        </AuthSessionContext.Provider>
      </MemoryRouter>,
    )
    return { session, onLinked }
  }

  it('links an Apple account', async () => {
    const { session, onLinked } = await renderAccount('link')
    await finishScript('load')
    await press('Continue with Apple')
    expect(session.linkCurrentAccountWithApple).toHaveBeenCalledExactlyOnceWith('apple-token')
    expect(onLinked).toHaveBeenCalledOnce()
  })

  it('deletes without Apple, when asked again, after a script that never came', async () => {
    vi.useFakeTimers()
    try {
      const { session } = await renderAccount('delete')
      await press('Delete account')
      await press('Delete for good')
      await act(() => vi.advanceTimersByTimeAsync(10_000))
      expect(screen.getByRole('alert')).toHaveTextContent('nothing was deleted')
      expect(session.deleteAccount).not.toHaveBeenCalled()

      await press('Delete for good')
      expect(session.deleteAccount).toHaveBeenCalledExactlyOnceWith({})
    } finally {
      vi.useRealTimers()
    }
  })

  it('sends a new code of Apple with the deletion', async () => {
    const { session } = await renderAccount('delete')
    await press('Delete account')
    // Before the press, so that the browser does not block the window.
    await finishScript('load')
    await press('Delete for good')
    expect(session.deleteAccount).toHaveBeenCalledExactlyOnceWith({
      apple_authorization_code: 'code',
    })
  })

  it('names the website as a way in', async () => {
    const { signInText } = await import('./signInText')
    const { profile } = buildAuthSession({ appleLinked: true })
    expect(signInText(profile)).toContain('Sign in with Apple in any browser.')
  })
})
