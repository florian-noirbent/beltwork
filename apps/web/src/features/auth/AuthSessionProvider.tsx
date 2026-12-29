import type { ReactNode } from 'react'
import { useMemo } from 'react'
import { useSessionProfileState } from '../../hooks/useSessionProfileState'
import { AuthSessionContext, type AuthSessionContextValue } from './authSessionContext'

type AuthSessionProviderProps = {
  children: ReactNode
}

export function AuthSessionProvider({ children }: AuthSessionProviderProps) {
  const sessionState = useSessionProfileState()

  const value = useMemo<AuthSessionContextValue>(
    () => ({
      hasSession: sessionState.hasSession,
      isBootstrapping: sessionState.isBootstrapping,
      profile: sessionState.profile,
      settingsForm: sessionState.settingsForm,
      startNowAsGuest: sessionState.startNowAsGuest,
      signIn: sessionState.signIn,
      signInWithGoogleToken: sessionState.signInWithGoogleToken,
      saveSettings: sessionState.saveSettings,
      disconnect: sessionState.disconnect,
      linkCurrentAccountWithGoogle: sessionState.linkCurrentAccountWithGoogle,
      resetPassword: sessionState.resetPassword,
      deleteAccount: sessionState.deleteAccount,
      setSettingsDisplayName: (nextDisplayName: string) =>
        sessionState.setSettingsForm((current) => ({ ...current, displayName: nextDisplayName })),
      setSettingsEmail: (nextEmail: string) =>
        sessionState.setSettingsForm((current) => ({ ...current, email: nextEmail })),
      setSettingsPassword: (nextPassword: string) =>
        sessionState.setSettingsForm((current) => ({ ...current, password: nextPassword })),
      setSettingsCurrentPassword: (nextPassword: string) =>
        sessionState.setSettingsForm((current) => ({ ...current, currentPassword: nextPassword })),
      setSettingsPortrait: (nextPortrait: number) =>
        sessionState.setSettingsForm((current) => ({ ...current, portrait: nextPortrait })),
    }),
    [sessionState],
  )

  return <AuthSessionContext.Provider value={value}>{children}</AuthSessionContext.Provider>
}
