import { useCatalog } from '../../features/catalog/useCatalog'
import type { MarketHub, MarketTrip } from '../../features/market/marketModels'
import { formatCredits } from '../../features/wallet/creditsFormat'
import { useNowMs } from '../../hooks/useNowMs'
import { stationSectionTitleClassName, stationSectionWrapperClassName } from '../styles'
import { formatUnits } from './marketFormat'
import { CYCLER_NAME, tripCountdownText, tripLineVerb } from './marketPresentation'
import { EmptyState } from '../../components/feedback/StateMessages'

type TripListProps = {
  trips: readonly MarketTrip[]
  hubs: readonly MarketHub[]
}

/** How often the countdowns move, in milliseconds. */
const COUNTDOWN_TICK_MS = 1_000

/**
 * The player's trips, newest first: active ones with live countdowns to the arrival and the
 * return, and the latest completed ones, each with the prices the commit fixed. Delivery trips to
 * the Aldrin Cycler are listed too, because each one takes a freighter.
 */
export function TripList({ trips, hubs }: TripListProps) {
  const { resources } = useCatalog()
  const hasActiveTrip = trips.some((trip) => trip.phase !== 'completed')
  const nowMs = useNowMs(hasActiveTrip, COUNTDOWN_TICK_MS)
  const destinationName = (trip: MarketTrip) =>
    trip.destination === 'cycler'
      ? CYCLER_NAME
      : (hubs.find((hub) => hub.id === trip.hubId)?.name ?? trip.hubId)

  return (
    <section aria-label="Trips" className={stationSectionWrapperClassName}>
      <h2 className={stationSectionTitleClassName}>Trips</h2>
      {trips.length === 0 ? (
        <EmptyState>No trip yet.</EmptyState>
      ) : (
        <ul className="grid gap-2">
          {trips.map((trip) => (
            <li
              key={trip.id}
              aria-label={`Trip to ${destinationName(trip)}`}
              className="rounded-lg border border-slate-300/20 p-2 text-sm"
            >
              <p className="flex justify-between gap-2">
                <span>{destinationName(trip)}</span>
                <span className="text-xs text-slate-300">{tripCountdownText(trip, nowMs)}</span>
              </p>
              <ul className="mt-1 grid gap-0.5 text-xs text-slate-300">
                {trip.lines.map((line) => (
                  <li key={`${line.side}-${line.resourceId}`}>
                    {tripLineVerb(line.side)} {formatUnits(line.quantity)}{' '}
                    {resources.name(line.resourceId)} for {formatCredits(line.totalCredits)}
                    {line.commissionCredits > 0
                      ? ` (commission ${formatCredits(line.commissionCredits)})`
                      : ''}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
