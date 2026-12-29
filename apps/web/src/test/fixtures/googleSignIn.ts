import { vi } from 'vitest'

/** A build with Google sign-in. The answer signs in with Google's button and the token. */
export function stubGoogleSignIn() {
  const renderButton = vi.fn()
  let callback: (response: { credential: string }) => void = () => undefined
  vi.stubEnv('VITE_GOOGLE_CLIENT_ID', 'client-id')
  vi.stubGlobal('google', {
    accounts: {
      id: {
        initialize: (config: { callback: typeof callback }) => {
          callback = config.callback
        },
        renderButton,
      },
    },
  })
  return { renderButton, signIn: (idToken: string) => callback({ credential: idToken }) }
}
