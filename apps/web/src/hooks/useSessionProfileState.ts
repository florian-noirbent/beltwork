import { t } from '@lingui/core/macro'
import type { AccountSettingsRequest, AuthProfile, DeleteAccountRequest } from '@beltwork/contracts'
import { type SubmitEvent, useCallback, useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import {
  bootstrapSession,
  deleteAccount as deleteAccountApi,
  linkAppleAccount,
  linkGoogleAccount,
  logoutSession,
  resetPassword as resetPasswordApi,
  saveAccountSettings,
  signInWithApple,
  signInWithEmailPassword,
  signInWithGoogle,
  startNowAsGuest as startNowAsGuestApi,
} from '../features/auth/api'
import { isNativeApp } from '../native/nativeApp'
import { SessionStorageError } from '../native/sessionStorageError'
import type { Profile } from '../types/app'

function getDefaultGuestProfile(): Profile {
  return {
    id: '',
    authType: 'guest',
    displayName: 'Calm Prospector 0421',
    email: '',
    hasPassword: false,
    googleLinked: false,
    googleLinkedEmail: '',
    appleLinked: false,
    appleLinkedEmail: '',
    portrait: 1,
  }
}

function toProfile(authProfile: AuthProfile): Profile {
  return {
    id: authProfile.id,
    authType: authProfile.auth_type,
    displayName: authProfile.display_name,
    email: authProfile.email,
    hasPassword: authProfile.has_password,
    googleLinked: authProfile.google_linked,
    googleLinkedEmail: authProfile.google_linked_email,
    appleLinked: authProfile.apple_linked,
    appleLinkedEmail: authProfile.apple_linked_email,
    portrait: authProfile.portrait,
  }
}

/**
 * Only in the phone apps, which must not take it for a signed-out player: the game server did not
 * answer, or the phone did not give the session token back.
 */
export type BootstrapFailure = 'unreachable' | 'session_unreadable'

function bootstrapFailureOf(error: unknown): BootstrapFailure {
  return error instanceof SessionStorageError ? 'session_unreadable' : 'unreachable'
}

export function useSessionProfileState() {
  const [hasSession, setHasSession] = useState(false)
  const [isBootstrapping, setIsBootstrapping] = useState(true)
  const [bootstrapFailure, setBootstrapFailure] = useState<BootstrapFailure | null>(null)
  const [bootstrapAttempt, setBootstrapAttempt] = useState(0)
  const [profile, setProfile] = useState<Profile>(getDefaultGuestProfile)

  const showSignedOut = useCallback(() => {
    setHasSession(false)
    setProfile(getDefaultGuestProfile())
  }, [])

  const showSignedIn = useCallback((authProfile: AuthProfile) => {
    setHasSession(true)
    setProfile(toProfile(authProfile))
  }, [])

  useEffect(() => {
    let isMounted = true

    async function loadSession() {
      try {
        const response = await bootstrapSession()
        if (!isMounted) {
          return
        }

        if (!response.authenticated) {
          showSignedOut()
          return
        }

        showSignedIn(response.profile)
      } catch (error) {
        // The session could not be resolved: show the sign-in page, from which the player can start
        // again.
        if (isMounted) {
          showSignedOut()
          setBootstrapFailure(isNativeApp() ? bootstrapFailureOf(error) : null)
        }
      } finally {
        if (isMounted) {
          setIsBootstrapping(false)
        }
      }
    }

    void loadSession()

    return () => {
      isMounted = false
    }
  }, [bootstrapAttempt, showSignedIn, showSignedOut])

  const retryBootstrap = useCallback(() => {
    setBootstrapFailure(null)
    setIsBootstrapping(true)
    setBootstrapAttempt((attempt) => attempt + 1)
  }, [])

  const forgetSession = useCallback(async () => {
    const { writeSessionToken } = await import('../native/appSession')
    await writeSessionToken(null)
    retryBootstrap()
  }, [retryBootstrap])

  async function startNowAsGuest(): Promise<boolean> {
    const response = await startNowAsGuestApi()
    showSignedIn(response.profile)
    return true
  }

  async function signIn(event: SubmitEvent<HTMLFormElement>): Promise<boolean> {
    event.preventDefault()

    const formData = new FormData(event.currentTarget)
    const email = String(formData.get('email') ?? '').trim()
    const password = String(formData.get('password') ?? '')

    if (email.length === 0 || password.length === 0) {
      return false
    }

    const response = await signInWithEmailPassword(email, password)
    showSignedIn(response.profile)
    return true
  }

  async function signInWithGoogleToken(idToken: string): Promise<boolean> {
    const response = await signInWithGoogle(idToken)
    showSignedIn(response.profile)
    return true
  }

  async function signInWithAppleToken(idToken: string): Promise<void> {
    const response = await signInWithApple(idToken)
    showSignedIn(response.profile)
  }

  async function updateAccount(settings: AccountSettingsRequest): Promise<void> {
    const response = await saveAccountSettings(settings)
    setProfile(toProfile(response.profile))
  }

  async function disconnect(): Promise<boolean> {
    if (profile.authType === 'guest') {
      const confirmed = window.confirm(
        t`You are using a guest session. Disconnecting now will delete this guest progress. Activate your account with email and password before disconnecting if you want to keep your save. Disconnect anyway?`,
      )
      if (!confirmed) {
        return false
      }
    }

    await logoutSession()
    showSignedOut()

    return true
  }

  async function resetPassword(token: string, password: string): Promise<void> {
    const response = await resetPasswordApi(token, password)
    showSignedIn(response.profile)
  }

  async function deleteAccount(proof: DeleteAccountRequest): Promise<void> {
    await deleteAccountApi(proof)
    // The shell leaves for the login page as soon as it renders without a session. That must be over
    // when this resolves, or it would undo the caller's own navigation.
    flushSync(showSignedOut)
  }

  async function linkCurrentAccountWithGoogle(idToken: string): Promise<boolean> {
    const response = await linkGoogleAccount(idToken)
    setProfile(toProfile(response.profile))
    return true
  }

  async function linkCurrentAccountWithApple(idToken: string): Promise<void> {
    const response = await linkAppleAccount(idToken)
    setProfile(toProfile(response.profile))
  }

  return {
    hasSession,
    isBootstrapping,
    bootstrapFailure,
    retryBootstrap,
    forgetSession,
    profile,
    startNowAsGuest,
    signIn,
    signInWithGoogleToken,
    signInWithAppleToken,
    updateAccount,
    disconnect,
    linkCurrentAccountWithGoogle,
    linkCurrentAccountWithApple,
    resetPassword,
    deleteAccount,
  }
}
