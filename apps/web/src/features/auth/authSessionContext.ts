import type { SubmitEvent } from 'react'
import { createContext } from 'react'
import type { AccountSettingsRequest, DeleteAccountRequest } from '@beltwork/contracts'
import type { BootstrapFailure } from '../../hooks/useSessionProfileState'
import type { Profile } from '../../types/app'

export type AuthSessionContextValue = {
  hasSession: boolean
  isBootstrapping: boolean
  /** In the phone apps: nobody knows whether the player is signed in, for this reason. */
  bootstrapFailure: BootstrapFailure | null
  retryBootstrap: () => void
  /** For a session that the phone cannot read any more. The player then signs in again. */
  forgetSession: () => Promise<void>
  profile: Profile
  startNowAsGuest: () => Promise<boolean>
  signIn: (event: SubmitEvent<HTMLFormElement>) => Promise<boolean>
  signInWithGoogleToken: (idToken: string) => Promise<boolean>
  signInWithAppleToken: (idToken: string) => Promise<void>
  /** Rejects when the API refuses the settings. */
  updateAccount: (settings: AccountSettingsRequest) => Promise<void>
  disconnect: () => Promise<boolean>
  linkCurrentAccountWithGoogle: (idToken: string) => Promise<boolean>
  linkCurrentAccountWithApple: (idToken: string) => Promise<void>
  /** Signs the player in with the new password. Rejects when the API refuses the token. */
  resetPassword: (token: string, password: string) => Promise<void>
  /** Deletes the player for good and signs out. Rejects when the API refuses it. */
  deleteAccount: (proof: DeleteAccountRequest) => Promise<void>
}

export const AuthSessionContext = createContext<AuthSessionContextValue | null>(null)
