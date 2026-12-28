import { useCatalog } from '../../features/catalog/useCatalog'
import type { MarketHub, MarketTrip } from '../../features/market/marketModels'
import { formatCredits } from '../../features/wallet/creditsFormat'
import { ProgressBar } from '../../components/ProgressBar'
import { useNowMs } from '../../hooks/useNowMs'
import {
  stationSectionTitleClassName,
  stationSectionWrapperClassName,
} from '../../components/styles'
import { formatUnits } from './marketFormat'
import {
  tripCountdownText,
  tripDestinationName,
  tripLineVerb,
  tripProgress,
} from './marketPresentation'
import { EmptyState, LoadingState } from '../../components/feedback/StateMessages'

type TripListProps = {
  /** `null` while they load. */
  trips: readonly MarketTrip[] | null
  hubs: readonly MarketHub[]
}

const COUNTDOWN_TICK_MS = 1_000

/** Newest first. Delivery trips are listed too, because each one takes a freighter. */
export function TripList({ trips, hubs }: TripListProps) {
  return (
    <section aria-label="Trips" className={stationSectionWrapperClassName}>
      <h2 className={stationSectionTitleClassName}>Trips</h2>
      {trips === null ? (
        <LoadingState>Loading the trips...</LoadingState>
      ) : trips.length === 0 ? (
        <EmptyState>No trip yet.</EmptyState>
      ) : (
        <TripRows trips={trips} hubs={hubs} />
      )}
    </section>
  )
}

type TripRowsProps = {
  trips: readonly MarketTrip[]
  hubs: readonly MarketHub[]
  /** Rows on top of each other by default. */
  className?: string
}

/**
 * A trip under way has a countdown and a bar that fills from the launch to the return. A sale is
 * shown at what it pays once the commission is taken.
 */
export function TripRows({ trips, hubs, className = 'grid gap-3' }: TripRowsProps) {
  const { resources } = useCatalog()
  const hasActiveTrip = trips.some((trip) => trip.phase !== 'completed')
  const nowMs = useNowMs(hasActiveTrip, COUNTDOWN_TICK_MS)

  return (
    <ul className={className}>
      {trips.map((trip) => {
        const destination = tripDestinationName(trip, hubs)
        return (
          <li key={trip.id} aria-label={`Trip to ${destination}`} className="grid gap-1 text-sm">
            <p className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="font-medium text-slate-50">{destination}</span>
              <span className="text-xs text-slate-300">{tripCountdownText(trip, nowMs)}</span>
            </p>
            {trip.phase === 'completed' ? null : (
              <ProgressBar
                progress={tripProgress(trip, nowMs)}
                colorClassName="bg-sky-400"
                label={`Progress of the trip to ${destination}`}
              />
            )}
            <ul className="grid gap-0.5 text-xs text-slate-300">
              {trip.lines.map((line) => (
                <li key={`${line.side}-${line.resourceId}`}>
                  {tripLineVerb(line.side)} {formatUnits(line.quantity)}{' '}
                  {resources.name(line.resourceId)} for{' '}
                  {formatCredits(line.totalCredits - line.commissionCredits)}
                </li>
              ))}
            </ul>
          </li>
        )
      })}
    </ul>
  )
}
