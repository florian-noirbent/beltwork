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
    <section aria-label="Mining queue" className="grid gap-2">
      <p className="m-0 text-slate-200">Mining queue</p>
      <ol className="m-0 grid list-none gap-2 p-0">
        {trips.map((trip) => (
          <li
            key={trip.id}
            className="flex items-center gap-2 rounded-md border border-slate-600/35 bg-slate-900/70 p-2"
          >
            <span className="bw-figure text-xs text-slate-400">{trip.position}</span>
            <span className="min-w-0 flex-1">
              Waiting to start
              {showAsteroidId ? (
                <span className="block text-xs break-all text-slate-300">
                  Asteroid: {trip.asteroidId}
                </span>
              ) : null}
            </span>
            <button
              type="button"
              aria-label={`Cancel waiting trip ${trip.position}`}
              disabled={isActionPending}
              className="rounded-md border border-slate-300/20 bg-slate-800/75 px-3 py-1 text-sm text-slate-100 transition hover:bg-slate-700/80 disabled:cursor-not-allowed disabled:opacity-60"
              onClick={() => {
                onCancel(trip.id)
              }}
            >
              Cancel
            </button>
          </li>
        ))}
      </ol>
    </section>
  )
}
