import {
  COMMANDER_PORTRAIT_COUNT,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
} from '@beltwork/contracts'
import { type SubmitEvent, useCallback, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { apiErrorCodeOf } from '../api/errors'
import { requestErrorMessage } from '../api/requestErrorMessage'
import { DeleteAccount } from '../components/account/DeleteAccount'
import { CommanderPortrait } from '../components/station/CommanderPortrait'
import { UiIcon } from '../components/icons/UiIcon'
import { SiteLinks } from '../components/site/SiteLinks'
import { GoogleSignInButton } from '../features/auth/GoogleSignInButton'
import { useAuthSession } from '../features/auth/useAuthSession'
import {
  stationButtonClassName,
  stationFieldClassName,
  stationSecondaryButtonClassName,
  stationLabelClassName,
  stationSectionTitleClassName,
  stationSectionWrapperClassName,
} from '../components/styles'

/** The portraits a player can pick, from 1 to `COMMANDER_PORTRAIT_COUNT`. */
const PORTRAITS = Array.from({ length: COMMANDER_PORTRAIT_COUNT }, (_, index) => index + 1)

type SettingsMessage = { isError: boolean; text: string }

function settingsErrorText(error: unknown, hasSentCurrentPassword: boolean): string {
  switch (apiErrorCodeOf(error)) {
    case 'invalid_credentials':
      return hasSentCurrentPassword
        ? 'Your current password is not right.'
        : 'Enter your current password to go on.'
    case 'email_already_used':
      return 'Another account uses this email.'
    default:
      return requestErrorMessage(error, 'Your settings could not be saved. Please try again.')
  }
}

export function AccountPage() {
  const navigate = useNavigate()
  const {
    disconnect,
    linkCurrentAccountWithGoogle,
    profile,
    saveSettings,
    setSettingsDisplayName,
    setSettingsEmail,
    setSettingsCurrentPassword,
    setSettingsPassword,
    setSettingsPortrait,
    settingsForm,
  } = useAuthSession()
  const [asksCurrentPassword, setAsksCurrentPassword] = useState(false)
  const [settingsMessage, setSettingsMessage] = useState<SettingsMessage | null>(null)
  const [googleMessage, setGoogleMessage] = useState<string | null>(null)

  const changesCredentials = settingsForm.password !== ''
  const showsCurrentPassword =
    changesCredentials && (asksCurrentPassword || profile.authType === 'local')

  const handleSave = async (event: SubmitEvent<HTMLFormElement>) => {
    try {
      await saveSettings(event)
      setSettingsMessage({ isError: false, text: 'Your settings are saved.' })
    } catch (error) {
      const code = apiErrorCodeOf(error)
      setSettingsMessage({ isError: true, text: settingsErrorText(error, showsCurrentPassword) })
      // A Google player can have a password too, which the profile does not tell.
      if (code === 'invalid_credentials') {
        setAsksCurrentPassword(true)
      }
    }
  }

  const handleGoogleLink = useCallback(
    async (idToken: string) => {
      try {
        await linkCurrentAccountWithGoogle(idToken)
        setGoogleMessage('Google account linked successfully.')
      } catch (error) {
        if (apiErrorCodeOf(error) === 'google_identity_in_use') {
          setGoogleMessage('This Google account is already linked to another profile.')
          return
        }

        setGoogleMessage('Failed to link Google account. Please try again.')
      }
    },
    [linkCurrentAccountWithGoogle],
  )

  const handleDisconnect = useCallback(async () => {
    if (await disconnect()) {
      navigate('/login')
    }
  }, [disconnect, navigate])

  const handleGoogleLinkError = useCallback((message: string) => {
    if (message === 'missing_google_client_id') {
      return
    }

    setGoogleMessage('Failed to initialize Google sign-in.')
  }, [])

  return (
    <div className="grid min-h-0 content-start gap-4 overflow-y-auto pb-4">
      <section aria-label="Account settings page" className={stationSectionWrapperClassName}>
        <h2 className={stationSectionTitleClassName}>Account settings</h2>
        <p>Set your commander portrait, display name, email and password.</p>
        <form onSubmit={(event) => void handleSave(event)} className="grid gap-2">
          <fieldset className="m-0 grid gap-2 border-0 p-0">
            <legend className={`${stationLabelClassName} mb-2`}>Commander portrait</legend>
            <div className="flex items-center gap-4">
              <CommanderPortrait
                portrait={settingsForm.portrait}
                className="size-24 shrink-0 rounded-2xl ring-1 ring-sky-300/30"
              />
              <div className="grid w-fit grid-cols-8 gap-1.5 max-[740px]:grid-cols-4">
                {PORTRAITS.map((portrait) => (
                  <label
                    key={portrait}
                    className="group relative cursor-pointer rounded-xl focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-sky-300"
                  >
                    <input
                      type="radio"
                      name="settings-portrait"
                      value={portrait}
                      checked={settingsForm.portrait === portrait}
                      onChange={() => setSettingsPortrait(portrait)}
                      className="peer sr-only"
                    />
                    <span className="sr-only">Portrait {portrait}</span>
                    <CommanderPortrait
                      portrait={portrait}
                      className="size-14 rounded-xl opacity-70 ring-1 ring-slate-300/15 transition duration-200 ease-out group-hover:opacity-100 group-hover:ring-slate-200/40 peer-checked:opacity-100 peer-checked:ring-2 peer-checked:ring-sky-300"
                    />
                  </label>
                ))}
              </div>
            </div>
          </fieldset>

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
            autoComplete="new-password"
            minLength={PASSWORD_MIN_LENGTH}
            maxLength={PASSWORD_MAX_LENGTH}
            aria-describedby="settings-password-rule"
            value={settingsForm.password}
            onChange={(event) => setSettingsPassword(event.target.value)}
            className={stationFieldClassName}
          />
          <p id="settings-password-rule" className="text-sm text-slate-300">
            {PASSWORD_MIN_LENGTH} to {PASSWORD_MAX_LENGTH} characters. A new email needs a password
            too.
          </p>

          {showsCurrentPassword ? (
            <>
              <label htmlFor="settings-current-password" className={stationLabelClassName}>
                Current password
              </label>
              <input
                id="settings-current-password"
                type="password"
                autoComplete="current-password"
                required
                value={settingsForm.currentPassword}
                onChange={(event) => setSettingsCurrentPassword(event.target.value)}
                className={stationFieldClassName}
              />
            </>
          ) : null}

          <button type="submit" className={stationButtonClassName}>
            Save settings
          </button>
          {settingsMessage === null ? null : (
            <p
              role={settingsMessage.isError ? 'alert' : 'status'}
              className={`m-0 text-sm ${settingsMessage.isError ? 'text-rose-200' : 'text-emerald-200'}`}
            >
              {settingsMessage.text}
            </p>
          )}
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
          {googleMessage ? (
            <p role="status" className="text-sm text-slate-300">
              {googleMessage}
            </p>
          ) : null}
        </div>
      </section>
      <section aria-label="Session" className={stationSectionWrapperClassName}>
        <h2 className={stationSectionTitleClassName}>Session</h2>
        <p>
          {profile.authType === 'guest'
            ? 'Disconnecting a guest session deletes its progress. Save an email and a password first to keep it.'
            : 'Sign out of Beltwork on this device.'}
        </p>
        <button
          type="button"
          onClick={() => void handleDisconnect()}
          className={`${stationSecondaryButtonClassName} flex w-fit items-center gap-2 hover:border-rose-300/40 hover:text-rose-200`}
        >
          <UiIcon name="power" />
          Disconnect
        </button>
      </section>
      <DeleteAccount />
      <SiteLinks label="About this game" />
    </div>
  )
}
