import type { CyclerReach } from '../../../features/contracts/cyclerReach'
import { formatDayTime, formatDurationMs } from '../../market/marketFormat'

type CyclerReachFiguresProps = {
  reach: CyclerReach
  nowMs: number
}

/** Computed in the browser (`cyclerReach`), so the times move with the clock without a request. */
export function CyclerReachFigures({ reach, nowMs }: CyclerReachFiguresProps) {
  const { tripNow, tripAtClosestApproach, closestApproachAtMs, lastDeliveryAtMs } = reach
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
      <dt className="text-slate-400">A trip now</dt>
      <dd>
        {tripNow === null
          ? 'Out of reach'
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
          ? 'None this week'
          : lastDeliveryAtMs < nowMs
            ? `${formatDayTime(lastDeliveryAtMs)} (passed)`
            : `${formatDayTime(lastDeliveryAtMs)} (in ${formatDurationMs(lastDeliveryAtMs - nowMs)})`}
      </dd>
    </dl>
  )
}
