import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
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
      <dt className="text-slate-400">
        <Trans>A trip now</Trans>
      </dt>
      <dd>
        {tripNow === null
          ? t`Out of reach`
          : t`${formatDurationMs(tripNow.outboundMs)} out, ${formatDurationMs(tripNow.returnMs)} back`}
      </dd>
      <dt className="text-slate-400">
        <Trans>Nearest pass</Trans>
      </dt>
      <dd>
        {[
          closestApproachAtMs <= nowMs
            ? t`${formatDayTime(closestApproachAtMs)} (passed)`
            : formatDayTime(closestApproachAtMs),
          tripAtClosestApproach === null
            ? null
            : t`${formatDurationMs(tripAtClosestApproach.outboundMs)} out, ${formatDurationMs(tripAtClosestApproach.returnMs)} back`,
        ]
          .filter((part) => part !== null)
          .join(': ')}
      </dd>
      <dt className="text-slate-400">
        <Trans>Last delivery</Trans>
      </dt>
      <dd>
        {lastDeliveryAtMs === null
          ? t`None this week`
          : lastDeliveryAtMs < nowMs
            ? t`${formatDayTime(lastDeliveryAtMs)} (passed)`
            : t`${formatDayTime(lastDeliveryAtMs)} (in ${formatDurationMs(lastDeliveryAtMs - nowMs)})`}
      </dd>
    </dl>
  )
}
