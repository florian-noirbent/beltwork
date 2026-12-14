import type { SubmitEvent } from 'react'
import { createContext } from 'react'
import type { Profile, SettingsForm } from '../../types/app'

/**
 * Session state and actions shared by `AuthSessionProvider` and read with `useAuthSession`.
 */
export type AuthSessionContextValue = {
  hasSession: boolean
  isBootstrapping: boolean
  profile: Profile
  settingsForm: SettingsForm
  lastUpdatedAt: Date
  startNowAsGuest: () => Promise<boolean>
  signIn: (event: SubmitEvent<HTMLFormElement>) => Promise<boolean>
  signInWithGoogleToken: (idToken: string) => Promise<boolean>
  saveSettings: (event: SubmitEvent<HTMLFormElement>) => Promise<boolean>
  disconnect: () => Promise<boolean>
  linkCurrentAccountWithGoogle: (idToken: string) => Promise<boolean>
  refreshLastUpdatedAt: () => void
  setSettingsDisplayName: (value: string) => void
  setSettingsEmail: (value: string) => void
  setSettingsPassword: (value: string) => void
}

export const AuthSessionContext = createContext<AuthSessionContextValue | null>(null)
