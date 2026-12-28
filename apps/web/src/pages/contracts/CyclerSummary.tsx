import type { CyclerReach } from '../../features/contracts/cyclerReach'
import { CYCLER_NAME } from '../market/marketPresentation'
import { formatDayTime, formatDurationMs } from '../market/marketFormat'
import {
  stationSectionTitleClassName,
  stationSectionWrapperClassName,
} from '../../components/styles'

type CyclerSummaryProps = {
  reach: CyclerReach
  nowMs: number
}

/** Computed in the browser (`cyclerReach`), so the times move with the clock without a request. */
export function CyclerSummary({ reach, nowMs }: CyclerSummaryProps) {
  return (
    <section aria-label={CYCLER_NAME} className={stationSectionWrapperClassName}>
      <h2 className={stationSectionTitleClassName}>{CYCLER_NAME}</h2>
      <CyclerReachFigures reach={reach} nowMs={nowMs} className="text-sm" />
    </section>
  )
}

type CyclerReachFiguresProps = CyclerSummaryProps & {
  className?: string
}

/** The cycler panel of the map shows them too. */
export function CyclerReachFigures({ reach, nowMs, className = '' }: CyclerReachFiguresProps) {
  const { tripNow, tripAtClosestApproach, closestApproachAtMs, lastDeliveryAtMs } = reach
  return (
    <dl className={`grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 ${className}`}>
      <dt className="text-slate-400">A trip now</dt>
      <dd>
        {tripNow === null
          ? 'A freighter that leaves now cannot reach the cycler before it leaves the map.'
          : `${formatDurationMs(tripNow.outboundMs)} out, ${formatDurationMs(tripNow.returnMs)} back`}
      </dd>
      <dt className="text-slate-400">Nearest pass</dt>
      <dd>
        {formatDayTime(closestApproachAtMs)}
        {closestApproachAtMs <= nowMs ? ' (passed)' : ''}
        {tripAtClosestApproach === null
          ? ''
          : `: ${formatDurationMs(tripAtClosestApproach.outboundMs)} out, ${formatDurationMs(tripAtClosestApproach.returnMs)} back`}
      </dd>
      <dt className="text-slate-400">Last delivery</dt>
      <dd>
        {lastDeliveryAtMs === null
          ? 'No delivery from your station reaches the cycler this week.'
          : lastDeliveryAtMs < nowMs
            ? `${formatDayTime(lastDeliveryAtMs)} (passed: the cycler is out of reach)`
            : `${formatDayTime(lastDeliveryAtMs)} (in ${formatDurationMs(lastDeliveryAtMs - nowMs)})`}
      </dd>
    </dl>
  )
}
