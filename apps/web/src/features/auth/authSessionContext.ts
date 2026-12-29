import type { SubmitEvent } from 'react'
import { createContext } from 'react'
import type { Profile, SettingsForm } from '../../types/app'

export type AuthSessionContextValue = {
  hasSession: boolean
  isBootstrapping: boolean
  profile: Profile
  settingsForm: SettingsForm
  startNowAsGuest: () => Promise<boolean>
  signIn: (event: SubmitEvent<HTMLFormElement>) => Promise<boolean>
  signInWithGoogleToken: (idToken: string) => Promise<boolean>
  /** Rejects when the API refuses the settings. */
  saveSettings: (event: SubmitEvent<HTMLFormElement>) => Promise<boolean>
  disconnect: () => Promise<boolean>
  linkCurrentAccountWithGoogle: (idToken: string) => Promise<boolean>
  /** Signs the player in with the new password. Rejects when the API refuses the token. */
  resetPassword: (token: string, password: string) => Promise<void>
  /** Deletes the player for good and signs out. Rejects when the API refuses it. */
  deleteAccount: (password?: string) => Promise<void>
  setSettingsDisplayName: (value: string) => void
  setSettingsEmail: (value: string) => void
  setSettingsPassword: (value: string) => void
  setSettingsCurrentPassword: (value: string) => void
  setSettingsPortrait: (value: number) => void
}

export const AuthSessionContext = createContext<AuthSessionContextValue | null>(null)
