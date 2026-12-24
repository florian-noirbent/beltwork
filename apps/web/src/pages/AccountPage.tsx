import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { GoogleSignInButton } from '../features/auth/GoogleSignInButton'
import {
  builtinCommanderIconIds,
  commanderIconFallbackPath,
  getCommanderIconPath,
} from '../features/auth/profileOptions'
import { useAuthSession } from '../features/auth/useAuthSession'
import {
  stationButtonClassName,
  stationDangerButtonClassName,
  stationFieldClassName,
  stationLabelClassName,
  stationSectionTitleClassName,
  stationSectionWrapperClassName,
} from './styles'

export function AccountPage() {
  const navigate = useNavigate()
  const {
    disconnect,
    linkCurrentAccountWithGoogle,
    profile,
    saveSettings,
    setSettingsDisplayName,
    setSettingsEmail,
    setSettingsPassword,
    setSettingsSelectedProfileImageId,
    settingsForm,
  } = useAuthSession()
  const [googleMessage, setGoogleMessage] = useState<string | null>(null)
  const [isCommanderPickerOpen, setIsCommanderPickerOpen] = useState(false)
  const commanderPickerRef = useRef<HTMLDivElement | null>(null)

  const handleGoogleLink = useCallback(
    async (idToken: string) => {
      try {
        await linkCurrentAccountWithGoogle(idToken)
        setGoogleMessage('Google account linked successfully.')
      } catch (error) {
        if (error instanceof Error && error.message === 'google_identity_in_use') {
          setGoogleMessage('This Google account is already linked to another profile.')
          return
        }

        setGoogleMessage('Failed to link Google account. Please try again.')
      }
    },
    [linkCurrentAccountWithGoogle],
  )

  const handleGoogleLinkError = useCallback((message: string) => {
    if (message === 'missing_google_client_id') {
      return
    }

    setGoogleMessage('Failed to initialize Google sign-in.')
  }, [])

  const handleDisconnect = useCallback(async () => {
    const didDisconnect = await disconnect()
    if (didDisconnect) {
      navigate('/login')
    }
  }, [disconnect, navigate])

  useEffect(() => {
    if (!isCommanderPickerOpen) {
      return
    }

    function handlePointerDown(event: PointerEvent) {
      if (!commanderPickerRef.current?.contains(event.target as Node)) {
        setIsCommanderPickerOpen(false)
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setIsCommanderPickerOpen(false)
      }
    }

    window.addEventListener('pointerdown', handlePointerDown)
    window.addEventListener('keydown', handleKeyDown)

    return () => {
      window.removeEventListener('pointerdown', handlePointerDown)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [isCommanderPickerOpen])

  return (
    <section aria-label="Account settings page" className={stationSectionWrapperClassName}>
      <h2 className={stationSectionTitleClassName}>Account settings</h2>
      <p>Update your commander identity, credentials, and linked sign-in methods.</p>
      <form onSubmit={saveSettings} className="grid gap-2">
        <div className="mt-1 grid gap-3">
          <div ref={commanderPickerRef} className="relative flex items-center gap-3">
            <button
              type="button"
              aria-label="Toggle commander icon picker"
              aria-expanded={isCommanderPickerOpen}
              aria-haspopup="dialog"
              onClick={() => setIsCommanderPickerOpen((current) => !current)}
              className="rounded-2xl border border-slate-200/15 bg-slate-950/80 p-1.5 transition hover:border-slate-200/30"
            >
              <img
                src={getCommanderIconPath(settingsForm.selectedProfileImageId)}
                alt=""
                className="h-14 w-14 rounded-xl object-cover"
                onError={(event) => {
                  event.currentTarget.onerror = null
                  event.currentTarget.src = commanderIconFallbackPath
                }}
              />
            </button>
            <div className="grid gap-1">
              <span className={stationLabelClassName}>Commander icon</span>
              <p className="text-sm text-slate-200">
                Select the portrait shown in the sidebar commander footer.
              </p>
            </div>

            {isCommanderPickerOpen ? (
              <div
                role="dialog"
                aria-label="Commander icon picker"
                className="absolute left-0 top-full z-20 mt-2 w-200 rounded-2xl border border-slate-300/15 bg-slate-950/95 p-3 shadow-[0_20px_40px_rgba(0,0,0,0.45)] backdrop-blur-md"
              >
                <div className="grid grid-cols-6 gap-3">
                  {builtinCommanderIconIds.map((iconId) => {
                    const isSelected = settingsForm.selectedProfileImageId === iconId
                    return (
                      <button
                        key={iconId}
                        type="button"
                        aria-label={`Select commander icon ${iconId}`}
                        aria-pressed={isSelected}
                        className={`overflow-hidden rounded-xl border bg-slate-950/70 p-1 transition ${
                          isSelected
                            ? 'border-sky-300 shadow-[0_0_0_2px_rgba(125,211,252,0.25)]'
                            : 'border-slate-300/15 hover:border-slate-200/30'
                        }`}
                        onClick={() => {
                          setSettingsSelectedProfileImageId(iconId)
                          setIsCommanderPickerOpen(false)
                        }}
                      >
                        <img
                          src={getCommanderIconPath(iconId)}
                          alt=""
                          className="aspect-square w-full rounded-xl object-cover"
                          onError={(event) => {
                            event.currentTarget.onerror = null
                            event.currentTarget.src = commanderIconFallbackPath
                          }}
                        />
                      </button>
                    )
                  })}
                </div>
              </div>
            ) : null}
          </div>
        </div>

        <label htmlFor="settings-display-name" className={stationLabelClassName}>
          Display name
        </label>
        <input
          id="settings-display-name"
          type="text"
          value={settingsForm.displayName}
          onChange={(event) => setSettingsDisplayName(event.target.value)}
          className={stationFieldClassName}
        />

        <label htmlFor="settings-email" className={stationLabelClassName}>
          Email
        </label>
        <input
          id="settings-email"
          type="email"
          value={settingsForm.email}
          onChange={(event) => setSettingsEmail(event.target.value)}
          className={stationFieldClassName}
        />

        <label htmlFor="settings-password" className={stationLabelClassName}>
          Password
        </label>
        <input
          id="settings-password"
          type="password"
          value={settingsForm.password}
          onChange={(event) => setSettingsPassword(event.target.value)}
          className={stationFieldClassName}
        />

        <button type="submit" className={stationButtonClassName}>
          Save settings
        </button>
      </form>

      <div className="mt-4 grid gap-2">
        {profile.googleLinked ? (
          <p className={stationLabelClassName}>
            Google Sign-In linked to: "{profile.googleLinkedEmail}"
          </p>
        ) : (
          <>
            <p className={stationLabelClassName}>Google Sign-In (not linked)</p>
            <GoogleSignInButton
              mode="link"
              onSuccess={handleGoogleLink}
              onError={handleGoogleLinkError}
            />
          </>
        )}
        {googleMessage ? <p className="text-sm text-slate-300">{googleMessage}</p> : null}
      </div>

      <div className="mt-4">
        <button
          type="button"
          onClick={handleDisconnect}
          className={stationDangerButtonClassName}
        >
          Disconnect
        </button>
      </div>
    </section>
  )
}
