import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { stationSmallButtonClassName } from '../../../../components/styles'
import { useCatalog } from '../../../../features/catalog/useCatalog'
import type { WaitingBuildRow } from '../../../../types/app'
import type { StationPanelContext } from '../types'

/** The jobs that wait behind the running one, in the order they start. Nothing when none waits. */
export function WaitingBuildList({ context }: { context: StationPanelContext }) {
  const { jobs } = context.constructionQueue
  if (jobs.length === 0) {
    return null
  }

  return (
    <section
      aria-label={t`Construction queue`}
      className="grid gap-2 rounded-md border border-slate-400/30 bg-slate-900/55 p-3 text-sm text-slate-100"
    >
      <p className="m-0 font-medium">
        <Trans>Construction queue</Trans>
      </p>
      <ol className="m-0 grid list-none gap-2 p-0">
        {jobs.map((job) => (
          <WaitingBuildItem key={job.id} job={job} context={context} />
        ))}
      </ol>
      <p className="m-0 text-xs text-slate-300">
        <Trans>
          Each job starts when the one before it ends. Cancelling gives its full cost back.
        </Trans>
      </p>
    </section>
  )
}

function WaitingBuildItem({
  job,
  context,
}: {
  job: WaitingBuildRow
  context: StationPanelContext
}) {
  const { buildings } = useCatalog()
  const building = buildings.name(job.buildingType)
  const name = job.level === 1 ? t`Build ${building}` : t`Upgrade ${building} to level ${job.level}`

  return (
    <li className="flex items-center gap-2">
      <span className="bw-figure text-xs text-slate-400">{job.position}</span>
      <span className="min-w-0 flex-1">
        {name}
        <span className="block text-xs text-slate-300">
          <Trans>Slot {job.slotIndex}, paid</Trans>
        </span>
      </span>
      <button
        type="button"
        aria-label={t`Cancel: ${name}`}
        disabled={context.isActionPending}
        className={stationSmallButtonClassName}
        onClick={() => {
          void context.onCancelWaitingBuild(job.id)
        }}
      >
        <Trans>Cancel</Trans>
      </button>
    </li>
  )
}
