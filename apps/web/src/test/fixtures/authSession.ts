import { vi } from 'vitest'
import type { AuthSessionContextValue } from '../../features/auth/authSessionContext'
import type { Profile } from '../../types/app'

/** The session of a guest, with spy actions that succeed. */
export function buildAuthSession(profile: Partial<Profile> = {}): AuthSessionContextValue {
  return {
    hasSession: true,
    isBootstrapping: false,
    profile: {
      id: 'player-1',
      authType: 'guest',
      displayName: 'Pilot Ada',
      email: '',
      googleLinked: false,
      googleLinkedEmail: '',
      hasPassword: false,
      portrait: 3,
      ...profile,
    },
    settingsForm: {
      displayName: 'Pilot Ada',
      email: '',
      password: '',
      currentPassword: '',
      portrait: 3,
    },
    startNowAsGuest: vi.fn(async () => true),
    signIn: vi.fn(async () => true),
    signInWithGoogleToken: vi.fn(async () => true),
    saveSettings: vi.fn(async () => true),
    disconnect: vi.fn(async () => true),
    linkCurrentAccountWithGoogle: vi.fn(async () => true),
    resetPassword: vi.fn(async () => undefined),
    deleteAccount: vi.fn(async () => undefined),
    setSettingsDisplayName: vi.fn(),
    setSettingsEmail: vi.fn(),
    setSettingsPassword: vi.fn(),
    setSettingsCurrentPassword: vi.fn(),
    setSettingsPortrait: vi.fn(),
  }
}
