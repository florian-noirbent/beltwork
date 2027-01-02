import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { COMMANDER_PORTRAIT_COUNT } from '@beltwork/contracts'
import { lazy, Suspense, type SubmitEvent, useCallback, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AudioSettings } from '../components/account/AudioSettings'
import { BlockedPlayers } from '../components/account/BlockedPlayers'
import { ChangePassword } from '../components/account/ChangePassword'
import { DeleteAccount } from '../components/account/DeleteAccount'
import { EffectsSettings } from '../components/account/EffectsSettings'
import { FormMessage } from '../components/account/FormMessage'
import { LanguageSettings } from '../components/account/LanguageSettings'
import { LinkGoogle } from '../components/account/LinkGoogle'
import { PasswordField } from '../components/account/PasswordField'
import { SaveAccountForm } from '../components/account/SaveAccountForm'
import { useAccountRequest } from '../components/account/useAccountRequest'
import { CommanderPortrait } from '../components/station/CommanderPortrait'
import { UiIcon } from '../components/icons/UiIcon'
import { SiteLinks } from '../components/site/SiteLinks'
import { LinkApple } from '../features/auth/appleSignIn'
import { signInText } from '../features/auth/signInText'
import { useAuthSession } from '../features/auth/useAuthSession'
import { isNativeApp } from '../native/nativeApp'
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

/** Only in the phone apps. A browser never downloads its code. */
const NotificationSettings = isNativeApp()
  ? lazy(() =>
      import('../native/NotificationSettings').then((module) => ({
        default: module.NotificationSettings,
      })),
    )
  : null

type SettingsDraft = { displayName?: string; email?: string; portrait?: number }

export function AccountPage() {
  const navigate = useNavigate()
  const { disconnect, profile, updateAccount } = useAuthSession()
  const { run, isSaving, error } = useAccountRequest()
  /** What the player changed and did not save yet. */
  const [draft, setDraft] = useState<SettingsDraft>({})
  const [currentPassword, setCurrentPassword] = useState('')
  const [isSaved, setIsSaved] = useState(false)
  const [accountChange, setAccountChange] = useState<'saved' | 'apple' | 'google' | null>(null)

  const accountTexts = {
    saved: t`Your account is saved. ${signInText(profile)}`,
    apple: t`Your Apple account is linked.`,
    google: t`Your Google account is linked.`,
  }

  const { displayName, email, portrait: chosenPortrait } = { ...profile, ...draft }
  const isNewEmail = email.trim() !== profile.email

  const edit = (change: SettingsDraft) => {
    setIsSaved(false)
    setDraft((current) => ({ ...current, ...change }))
  }

  const handleSave = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    setIsSaved(false)
    const hasSaved = await run(() =>
      updateAccount({
        display_name: displayName.trim() || profile.displayName,
        portrait: chosenPortrait,
        // The API takes a new email only with a password: the player keeps the one they have.
        ...(isNewEmail
          ? { email: email.trim(), password: currentPassword, current_password: currentPassword }
          : {}),
      }),
    )
    if (hasSaved) {
      setDraft({})
      setCurrentPassword('')
      setIsSaved(true)
    }
  }

  const handleDisconnect = useCallback(async () => {
    if (await disconnect()) {
      navigate('/login')
    }
  }, [disconnect, navigate])

  return (
    <div className="grid min-h-0 content-start gap-4 overflow-y-auto pb-4">
      {profile.authType === 'guest' ? (
        <section aria-label={t`Save your account`} className={stationSectionWrapperClassName}>
          <h2 className={stationSectionTitleClassName}>
            <Trans>Save your account</Trans>
          </h2>
          <p>
            <Trans>
              You play as a guest, and only this browser knows your station. With an account you
              keep all your progress on any device.
            </Trans>
          </p>
          <SaveAccountForm onSaved={() => setAccountChange('saved')} />
        </section>
      ) : null}
      <section aria-label={t`Account settings page`} className={stationSectionWrapperClassName}>
        <h2 className={stationSectionTitleClassName}>
          <Trans>Account settings</Trans>
        </h2>
        <FormMessage
          message={
            accountChange === null ? null : { kind: 'saved', text: accountTexts[accountChange] }
          }
        />
        <form onSubmit={(event) => void handleSave(event)} className="grid gap-2">
          <fieldset className="m-0 grid gap-2 border-0 p-0">
            <legend className={`${stationLabelClassName} mb-2`}>
              <Trans>Commander portrait</Trans>
            </legend>
            <div className="flex items-center gap-4">
              <CommanderPortrait
                portrait={chosenPortrait}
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
                      checked={chosenPortrait === portrait}
                      onChange={() => edit({ portrait })}
                      className="peer sr-only"
                    />
                    <span className="sr-only">
                      <Trans>Portrait {portrait}</Trans>
                    </span>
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
            <Trans>Display name</Trans>
          </label>
          <input
            id="settings-display-name"
            type="text"
            required
            maxLength={100}
            value={displayName}
            onChange={(event) => edit({ displayName: event.target.value })}
            className={stationFieldClassName}
          />

          {profile.hasPassword ? (
            <>
              <label htmlFor="settings-email" className={stationLabelClassName}>
                <Trans>Email</Trans>
              </label>
              <input
                id="settings-email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(event) => edit({ email: event.target.value })}
                className={stationFieldClassName}
              />
              {isNewEmail ? (
                <PasswordField
                  label={t`Current password`}
                  autoComplete="current-password"
                  hint={t`Needed to change your email.`}
                  value={currentPassword}
                  onChange={setCurrentPassword}
                />
              ) : null}
            </>
          ) : null}

          <button type="submit" disabled={isSaving} className={stationButtonClassName}>
            {isSaving ? t`Saving...` : t`Save settings`}
          </button>
          {error !== null ? (
            <FormMessage message={{ kind: 'failed', text: error }} />
          ) : isSaved ? (
            <FormMessage message={{ kind: 'saved', text: t`Your settings are saved.` }} />
          ) : null}
        </form>
      </section>
      {profile.authType === 'guest' ? null : (
        <section aria-label={t`Sign-in`} className={stationSectionWrapperClassName}>
          <h2 className={stationSectionTitleClassName}>
            <Trans>Sign-in</Trans>
          </h2>
          <ChangePassword />
          {profile.appleLinked ? (
            <p className={stationLabelClassName}>
              {profile.appleLinkedEmail === ''
                ? t`Sign in with Apple is linked`
                : t`Sign in with Apple is linked to: "${profile.appleLinkedEmail}"`}
            </p>
          ) : (
            <LinkApple
              heading={
                <p className={stationLabelClassName}>
                  <Trans>Sign in with Apple (not linked)</Trans>
                </p>
              }
              onLinked={() => setAccountChange('apple')}
            />
          )}
          {profile.googleLinked ? (
            <p className={stationLabelClassName}>
              <Trans>Google Sign-In linked to: "{profile.googleLinkedEmail}"</Trans>
            </p>
          ) : (
            <LinkGoogle
              heading={
                <p className={stationLabelClassName}>
                  <Trans>Google Sign-In (not linked)</Trans>
                </p>
              }
              onLinked={() => setAccountChange('google')}
            />
          )}
        </section>
      )}
      {NotificationSettings === null ? null : (
        <Suspense fallback={null}>
          <NotificationSettings />
        </Suspense>
      )}
      <LanguageSettings />
      <AudioSettings />
      <EffectsSettings />
      <BlockedPlayers />
      <section aria-label={t`Session`} className={stationSectionWrapperClassName}>
        <h2 className={stationSectionTitleClassName}>
          <Trans>Session</Trans>
        </h2>
        <p>
          {profile.authType === 'guest'
            ? t`Disconnecting a guest session deletes its progress. Save your account first to keep it.`
            : t`Sign out of Beltwork on this device.`}
        </p>
        <button
          type="button"
          onClick={() => void handleDisconnect()}
          className={`${stationSecondaryButtonClassName} flex w-fit items-center gap-2 hover:border-rose-300/40 hover:text-rose-200`}
        >
          <UiIcon name="power" />
          <Trans>Disconnect</Trans>
        </button>
      </section>
      <DeleteAccount />
      <SiteLinks label={t`About this game`} />
    </div>
  )
}
