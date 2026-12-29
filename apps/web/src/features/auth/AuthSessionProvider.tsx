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
      bootstrapFailure: sessionState.bootstrapFailure,
      retryBootstrap: sessionState.retryBootstrap,
      forgetSession: sessionState.forgetSession,
      profile: sessionState.profile,
      startNowAsGuest: sessionState.startNowAsGuest,
      signIn: sessionState.signIn,
      signInWithGoogleToken: sessionState.signInWithGoogleToken,
      signInWithAppleToken: sessionState.signInWithAppleToken,
      updateAccount: sessionState.updateAccount,
      disconnect: sessionState.disconnect,
      linkCurrentAccountWithGoogle: sessionState.linkCurrentAccountWithGoogle,
      linkCurrentAccountWithApple: sessionState.linkCurrentAccountWithApple,
      resetPassword: sessionState.resetPassword,
      deleteAccount: sessionState.deleteAccount,
    }),
    [sessionState],
  )

  return <AuthSessionContext.Provider value={value}>{children}</AuthSessionContext.Provider>
}
