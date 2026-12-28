import { Link } from 'react-router-dom'
import { StartConditions } from '../../components/site/StartConditions'
import { stationButtonClassName } from '../../components/styles'
import { useAuthSession } from '../../features/auth/useAuthSession'
import type { StartNow } from './useStartNow'

const buttonClassName = `${stationButtonClassName} min-h-12 px-8 text-lg`

/** A player who reads the page with a session goes back to their station instead. */
export function StartNowButton({ startNow }: { startNow: StartNow }) {
  const { hasSession } = useAuthSession()

  if (hasSession) {
    return (
      <Link to="/station" className={`${buttonClassName} inline-flex items-center`}>
        Back to your station
      </Link>
    )
  }
  return (
    <div className="grid justify-items-start gap-3">
      <button
        type="button"
        onClick={startNow.start}
        disabled={startNow.isStarting}
        className={buttonClassName}
      >
        {startNow.isStarting ? 'Starting...' : 'Start now'}
      </button>
      {startNow.error !== null ? (
        <p role="alert" className="m-0 text-sm text-rose-300">
          {startNow.error}
        </p>
      ) : (
        <p className="m-0 text-sm text-slate-300">
          No account needed. Add an email or Google later to keep your station.
        </p>
      )}
      <StartConditions />
    </div>
  )
}
