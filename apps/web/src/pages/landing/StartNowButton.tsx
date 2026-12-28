import { stationButtonClassName } from '../../components/styles'
import type { StartNow } from './useStartNow'

export function StartNowButton({ startNow }: { startNow: StartNow }) {
  return (
    <div className="grid justify-items-start gap-3">
      <button
        type="button"
        onClick={startNow.start}
        disabled={startNow.isStarting}
        className={`${stationButtonClassName} min-h-12 px-8 text-lg`}
      >
        {startNow.isStarting ? 'Starting...' : 'Start now'}
      </button>
      {startNow.hasFailed ? (
        <p role="alert" className="m-0 text-sm text-rose-300">
          Your station could not be created. Check your connection and try again.
        </p>
      ) : (
        <p className="m-0 text-sm text-slate-300">
          No account needed. Add an email or Google later to keep your station.
        </p>
      )}
    </div>
  )
}
