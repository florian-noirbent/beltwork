import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import type { StationFactoryBlockedReason, StationFactorySlowdownReason } from '@beltwork/contracts'
import { useCatalog } from '../../../../features/catalog/useCatalog'
import type { FactorySpeedIssue, InputShortage } from './factoryPanelModel'

type ReasonText = { title: string; detail: string }

/** See ADR-0006, section 5. */
const blockedReasonText: Record<StationFactoryBlockedReason, ReasonText> = {
  missing_inputs: {
    title: t`Missing inputs`,
    detail: t`The next cycle starts as soon as the station holds its inputs.`,
  },
  storage_full: {
    title: t`Storage full`,
    detail: t`The station holds more than its storage capacity, so no cycle starts until storage is freed or expanded.`,
  },
}

/** See ADR-0007, section 7. */
const slowdownReasonText: Record<StationFactorySlowdownReason, ReasonText> = {
  low_power: {
    title: t`Low power`,
    detail: t`Power generation does not cover the station demand, so cycles run slower. Build or upgrade the reactor.`,
  },
  too_hot: {
    title: t`Too hot`,
    detail: t`The radiators dissipate less heat than the station produces, so cycles run slower. Build or upgrade radiators.`,
  },
  no_water: {
    title: t`No water`,
    detail: t`Life support has run out of water, so cycles run at their slowest. Mine or buy water to restore it.`,
  },
}

type FactorySpeedNoticeProps = {
  issues: readonly FactorySpeedIssue[]
  /** A running cycle keeps the speed it started at, so the issues are the next one's. */
  isCycleRunning: boolean
}

/** Why the factory is not at full speed. Renders nothing when there is no reason. */
export function FactorySpeedNotice({ issues, isCycleRunning }: FactorySpeedNoticeProps) {
  if (issues.length === 0) {
    return null
  }

  return (
    <section
      aria-label={t`Why this factory is not at full speed`}
      className="grid gap-2 rounded-md border border-amber-300/40 bg-amber-950/30 p-3 text-sm text-amber-50"
    >
      <p className="m-0 font-semibold text-amber-200">
        {isCycleRunning ? t`Next cycle not at full speed` : t`Not at full speed`}
      </p>
      {isCycleRunning ? (
        <p className="m-0 text-xs text-amber-100/90">
          <Trans>The running cycle keeps the speed it started at.</Trans>
        </p>
      ) : null}
      <ul className="m-0 grid list-none gap-2 p-0">
        {issues.map((issue) => {
          const text =
            issue.kind === 'blocked'
              ? blockedReasonText[issue.reason]
              : slowdownReasonText[issue.reason]
          return (
            <li key={`${issue.kind}-${issue.reason}`} className="grid gap-1">
              <span className="font-medium">{text.title}</span>
              <span className="text-xs text-amber-100/90">{text.detail}</span>
              {issue.kind === 'blocked' && issue.reason === 'missing_inputs' ? (
                <ShortageList shortages={issue.shortages} />
              ) : null}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function ShortageList({ shortages }: { shortages: readonly InputShortage[] }) {
  const { resources } = useCatalog()
  if (shortages.length === 0) {
    return null
  }

  return (
    <ul aria-label={t`Missing inputs`} className="m-0 grid list-none gap-1 p-0 text-xs">
      {shortages.map((shortage) => (
        <li key={shortage.resourceId}>
          <Trans>
            {resources.name(shortage.resourceId)}: {shortage.needed} per cycle, {shortage.held} held
          </Trans>
        </li>
      ))}
    </ul>
  )
}
