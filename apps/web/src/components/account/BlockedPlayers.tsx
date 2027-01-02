import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useState } from 'react'
import { requestErrorMessage } from '../../api/requestErrorMessage'
import { useWorldChat } from '../../features/chat/useWorldChat'
import {
  stationSecondaryButtonClassName,
  stationSectionTitleClassName,
  stationSectionWrapperClassName,
} from '../styles'
import { FormMessage } from './FormMessage'

/** The section of the account page with the players whose chat messages are hidden. */
export function BlockedPlayers() {
  const { blockedPlayers, status, unblock } = useWorldChat()
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function handleUnblock(playerId: string) {
    setBusyId(playerId)
    setError(null)
    try {
      await unblock(playerId)
    } catch (unblockError) {
      setError(requestErrorMessage(unblockError, t`The player could not be unblocked. Try again.`))
    } finally {
      setBusyId(null)
    }
  }

  return (
    <section aria-label={t`Blocked players`} className={stationSectionWrapperClassName}>
      <h2 className={stationSectionTitleClassName}>
        <Trans>Blocked players</Trans>
      </h2>
      {status === 'error' ? (
        <p>
          <Trans>The list could not be loaded.</Trans>
        </p>
      ) : blockedPlayers.length === 0 ? (
        <p>
          <Trans>
            Nobody. To block a player, press the dots next to one of their chat messages.
          </Trans>
        </p>
      ) : (
        <ul className="m-0 grid list-none gap-1.5 p-0">
          {blockedPlayers.map(({ player_id: playerId, display_name: name }) => (
            <li key={playerId} className="flex items-center justify-between gap-3">
              <span className="min-w-0 truncate">{name}</span>
              <button
                type="button"
                aria-label={t`Unblock ${name}`}
                disabled={busyId !== null}
                onClick={() => void handleUnblock(playerId)}
                className={`${stationSecondaryButtonClassName} shrink-0`}
              >
                <Trans>Unblock</Trans>
              </button>
            </li>
          ))}
        </ul>
      )}
      <FormMessage message={error === null ? null : { kind: 'failed', text: error }} />
    </section>
  )
}
