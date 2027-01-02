import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { stationSmallButtonClassName } from '../styles'
import type { WaitingTripRow } from '../../types/app'

type WaitingTripListProps = {
  trips: readonly WaitingTripRow[]
  isActionPending: boolean
  onCancel: (tripId: string) => void
  showAsteroidId?: boolean
}

/**
 * The trips that wait for a rig, in the order they start. One also waits for the station's other rig
 * to leave its asteroid. Nothing when none waits.
 */
export function WaitingTripList({
  trips,
  isActionPending,
  onCancel,
  showAsteroidId = true,
}: WaitingTripListProps) {
  if (trips.length === 0) {
    return null
  }

  return (
    <section aria-label={t`Mining queue`} className="grid gap-2">
      <p className="m-0 text-slate-200">
        <Trans>Mining queue</Trans>
      </p>
      <ol className="m-0 grid list-none gap-2 p-0">
        {trips.map((trip) => (
          <li
            key={trip.id}
            className="flex items-center gap-2 rounded-md border border-slate-600/35 bg-slate-900/70 p-2"
          >
            <span className="bw-figure text-xs text-slate-400">{trip.position}</span>
            <span className="min-w-0 flex-1">
              <Trans>Waiting to start</Trans>
              {showAsteroidId ? (
                <span className="block text-xs break-all text-slate-300">
                  <Trans>Asteroid: {trip.asteroidId}</Trans>
                </span>
              ) : null}
            </span>
            <button
              type="button"
              aria-label={t`Cancel waiting trip ${trip.position}`}
              disabled={isActionPending}
              className={stationSmallButtonClassName}
              onClick={() => {
                onCancel(trip.id)
              }}
            >
              <Trans>Cancel</Trans>
            </button>
          </li>
        ))}
      </ol>
    </section>
  )
}
