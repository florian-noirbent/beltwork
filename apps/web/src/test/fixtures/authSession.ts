import { vi } from 'vitest'
import type { AuthSessionContextValue } from '../../features/auth/authSessionContext'
import type { Profile } from '../../types/app'

/** The session of a guest, with spy actions that succeed. */
export function buildAuthSession(profile: Partial<Profile> = {}): AuthSessionContextValue {
  return {
    hasSession: true,
    isBootstrapping: false,
    bootstrapFailure: null,
    retryBootstrap: vi.fn(),
    forgetSession: vi.fn(async () => undefined),
    profile: {
      id: 'player-1',
      authType: 'guest',
      displayName: 'Pilot Ada',
      email: '',
      hasPassword: false,
      googleLinked: false,
      googleLinkedEmail: '',
      appleLinked: false,
      appleLinkedEmail: '',
      portrait: 3,
      ...profile,
    },
    startNowAsGuest: vi.fn(async () => true),
    signIn: vi.fn(async () => true),
    signInWithGoogleToken: vi.fn(async () => true),
    signInWithAppleToken: vi.fn(async () => undefined),
    updateAccount: vi.fn(async () => undefined),
    disconnect: vi.fn(async () => true),
    linkCurrentAccountWithGoogle: vi.fn(async () => true),
    linkCurrentAccountWithApple: vi.fn(async () => undefined),
    resetPassword: vi.fn(async () => undefined),
    deleteAccount: vi.fn(async () => undefined),
  }
}
