import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useCatalog } from '../../features/catalog/useCatalog'
import type { MarketHub, MarketTrip } from '../../features/market/marketModels'
import { formatCredits } from '../../features/wallet/creditsFormat'
import { ProgressBar } from '../../components/ProgressBar'
import { useNowMs } from '../../hooks/useNowMs'
import { formatUnits } from './marketFormat'
import {
  tripCountdownText,
  tripDestinationName,
  tripLineVerb,
  tripProgress,
} from './marketPresentation'

const COUNTDOWN_TICK_MS = 1_000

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
          <li key={trip.id} aria-label={t`Trip to ${destination}`} className="grid gap-1 text-sm">
            <p className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="font-medium text-slate-50">{destination}</span>
              <span className="text-xs text-slate-300">{tripCountdownText(trip, nowMs)}</span>
            </p>
            {trip.phase === 'completed' ? null : (
              <ProgressBar
                isRunning
                progress={tripProgress(trip, nowMs)}
                colorClassName="bg-sky-400"
                label={t`Progress of the trip to ${destination}`}
              />
            )}
            <ul className="grid gap-0.5 text-xs text-slate-300">
              {trip.lines.map((line) => (
                <li key={`${line.side}-${line.resourceId}`}>
                  {tripLineVerb(line.side)} {formatUnits(line.quantity)}{' '}
                  {resources.name(line.resourceId)}
                  {line.side === 'help' ? null : (
                    <>
                      {' '}
                      <Trans>for {formatCredits(line.totalCredits - line.commissionCredits)}</Trans>
                    </>
                  )}
                </li>
              ))}
            </ul>
          </li>
        )
      })}
    </ul>
  )
}
