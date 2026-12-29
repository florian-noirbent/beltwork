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
      setError(requestErrorMessage(unblockError, 'The player could not be unblocked. Try again.'))
    } finally {
      setBusyId(null)
    }
  }

  return (
    <section aria-label="Blocked players" className={stationSectionWrapperClassName}>
      <h2 className={stationSectionTitleClassName}>Blocked players</h2>
      {status === 'error' ? (
        <p>The list could not be loaded.</p>
      ) : blockedPlayers.length === 0 ? (
        <p>Nobody. To block a player, press the dots next to one of their chat messages.</p>
      ) : (
        <ul className="m-0 grid list-none gap-1.5 p-0">
          {blockedPlayers.map(({ player_id: playerId, display_name: name }) => (
            <li key={playerId} className="flex items-center justify-between gap-3">
              <span className="min-w-0 truncate">{name}</span>
              <button
                type="button"
                aria-label={`Unblock ${name}`}
                disabled={busyId !== null}
                onClick={() => void handleUnblock(playerId)}
                className={`${stationSecondaryButtonClassName} shrink-0`}
              >
                Unblock
              </button>
            </li>
          ))}
        </ul>
      )}
      <FormMessage message={error === null ? null : { kind: 'failed', text: error }} />
    </section>
  )
}
