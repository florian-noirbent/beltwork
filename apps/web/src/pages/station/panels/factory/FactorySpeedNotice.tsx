import type { StationFactoryBlockedReason, StationFactorySlowdownReason } from '@beltwork/contracts'
import { useCatalog } from '../../../../features/catalog/useCatalog'
import type { FactorySpeedIssue, InputShortage } from './factoryPanelModel'

type ReasonText = { title: string; detail: string }

/** What each blocked reason means to the player (ADR-0006, section 5). */
const blockedReasonText: Record<StationFactoryBlockedReason, ReasonText> = {
  missing_inputs: {
    title: 'Missing inputs',
    detail: 'The next cycle starts as soon as the station holds its inputs.',
  },
  storage_full: {
    title: 'Storage full',
    detail:
      'The station holds more than its storage capacity, so no cycle starts until storage is freed or expanded.',
  },
}

/** What each slowdown reason means to the player (ADR-0007, section 7). */
const slowdownReasonText: Record<StationFactorySlowdownReason, ReasonText> = {
  low_power: {
    title: 'Low power',
    detail:
      'Power generation does not cover the station demand, so cycles run slower. Build or upgrade the reactor.',
  },
  too_hot: {
    title: 'Too hot',
    detail:
      'The radiators dissipate less heat than the station produces, so cycles run slower. Build or upgrade radiators.',
  },
  no_water: {
    title: 'No water',
    detail:
      'Life support has run out of water, so cycles run at their slowest. Mine or buy water to restore it.',
  },
}

type FactorySpeedNoticeProps = {
  issues: readonly FactorySpeedIssue[]
  /** Whether a cycle runs now. It keeps the speed it started at, so the issues are the next one's. */
  isCycleRunning: boolean
}

/**
 * The one area of the factory panel that says why the factory is not at full speed: the reason
 * its job is blocked, with the inputs it lacks, and the reason the station slows its cycles.
 * While a cycle runs it speaks of the next one: the running cycle keeps the speed it started at
 * (ADR-0007, section 7). It renders nothing when there is no reason.
 */
export function FactorySpeedNotice({ issues, isCycleRunning }: FactorySpeedNoticeProps) {
  if (issues.length === 0) {
    return null
  }

  return (
    <section
      aria-label="Why this factory is not at full speed"
      className="grid gap-2 rounded-md border border-amber-300/40 bg-amber-950/30 p-3 text-sm text-amber-50"
    >
      <p className="m-0 font-semibold text-amber-200">
        {isCycleRunning ? 'Next cycle not at full speed' : 'Not at full speed'}
      </p>
      {isCycleRunning ? (
        <p className="m-0 text-xs text-amber-100/90">
          The running cycle keeps the speed it started at.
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
    <ul aria-label="Missing inputs" className="m-0 grid list-none gap-1 p-0 text-xs">
      {shortages.map((shortage) => (
        <li key={shortage.resourceId}>
          {resources.name(shortage.resourceId)}: {shortage.needed} per cycle, {shortage.held} held
        </li>
      ))}
    </ul>
  )
}
