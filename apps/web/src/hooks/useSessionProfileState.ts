import type { AuthProfile } from '@beltwork/contracts'
import { type SubmitEvent, useCallback, useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import {
  bootstrapSession,
  deleteAccount as deleteAccountApi,
  linkGoogleAccount,
  logoutSession,
  resetPassword as resetPasswordApi,
  saveAccountSettings,
  signInWithEmailPassword,
  signInWithGoogle,
  startNowAsGuest as startNowAsGuestApi,
} from '../features/auth/api'
import type { Profile, SettingsForm } from '../types/app'

function getDefaultGuestProfile(): Profile {
  return {
    id: '',
    authType: 'guest',
    displayName: 'Calm Prospector 0421',
    email: '',
    googleLinked: false,
    googleLinkedEmail: '',
    hasPassword: false,
    portrait: 1,
  }
}

function toProfile(authProfile: AuthProfile): Profile {
  return {
    id: authProfile.id,
    authType: authProfile.auth_type,
    displayName: authProfile.display_name,
    email: authProfile.email,
    googleLinked: authProfile.google_linked,
    googleLinkedEmail: authProfile.google_linked_email,
    hasPassword: authProfile.has_password,
    portrait: authProfile.portrait,
  }
}

/** The settings form of a profile: its name, email and portrait, with empty passwords. */
function settingsFormOf(profile: Profile): SettingsForm {
  return {
    displayName: profile.displayName,
    email: profile.email,
    password: '',
    currentPassword: '',
    portrait: profile.portrait,
  }
}

const emptySettingsForm: SettingsForm = {
  displayName: '',
  email: '',
  password: '',
  currentPassword: '',
  portrait: 1,
}

export function useSessionProfileState() {
  const [hasSession, setHasSession] = useState(false)
  const [isBootstrapping, setIsBootstrapping] = useState(true)
  const [profile, setProfile] = useState<Profile>(getDefaultGuestProfile)
  const [settingsForm, setSettingsForm] = useState<SettingsForm>(emptySettingsForm)

  const showSignedOut = useCallback(() => {
    setHasSession(false)
    setProfile(getDefaultGuestProfile())
    setSettingsForm(emptySettingsForm)
  }, [])

  const showSignedIn = useCallback((authProfile: AuthProfile) => {
    const nextProfile = toProfile(authProfile)
    setHasSession(true)
    setProfile(nextProfile)
    setSettingsForm(settingsFormOf(nextProfile))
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
      } catch {
        // The session could not be resolved: show the sign-in page, from which the player can start
        // again.
        if (isMounted) {
          showSignedOut()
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
  }, [showSignedIn, showSignedOut])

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

  async function saveSettings(event: SubmitEvent<HTMLFormElement>): Promise<boolean> {
    event.preventDefault()

    const normalizedDisplayName = settingsForm.displayName.trim()
    const normalizedEmail = settingsForm.email.trim()
    const normalizedPassword = settingsForm.password

    const response = await saveAccountSettings({
      display_name: normalizedDisplayName.length > 0 ? normalizedDisplayName : profile.displayName,
      portrait: settingsForm.portrait,
      ...(normalizedEmail.length > 0 && normalizedPassword.length > 0
        ? {
            email: normalizedEmail,
            password: normalizedPassword,
            ...(settingsForm.currentPassword.length > 0
              ? { current_password: settingsForm.currentPassword }
              : {}),
          }
        : {}),
    })

    const nextProfile = toProfile(response.profile)
    setProfile(nextProfile)
    setSettingsForm(settingsFormOf(nextProfile))

    return true
  }

  async function disconnect(): Promise<boolean> {
    if (profile.authType === 'guest') {
      const confirmed = window.confirm(
        'You are using a guest session. Disconnecting now will delete this guest progress. Activate your account with email and password before disconnecting if you want to keep your save. Disconnect anyway?',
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

  async function deleteAccount(password?: string): Promise<void> {
    await deleteAccountApi(password)
    // The shell leaves for the login page as soon as it renders without a session. That must be over
    // when this resolves, or it would undo the caller's own navigation.
    flushSync(showSignedOut)
  }

  async function linkCurrentAccountWithGoogle(idToken: string): Promise<boolean> {
    const response = await linkGoogleAccount(idToken)
    const nextProfile = toProfile(response.profile)
    setProfile(nextProfile)
    setSettingsForm(settingsFormOf(nextProfile))
    return true
  }

  return {
    hasSession,
    isBootstrapping,
    profile,
    settingsForm,
    setSettingsForm,
    startNowAsGuest,
    signIn,
    signInWithGoogleToken,
    saveSettings,
    disconnect,
    linkCurrentAccountWithGoogle,
    resetPassword,
    deleteAccount,
  }
}
