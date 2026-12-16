import type { StationFactoryJobStatus } from '@beltwork/contracts'
import { ProgressBar } from '../../../../components/ProgressBar'
import { useCatalog } from '../../../../features/catalog/useCatalog'
import type { FactoryJobRow } from '../../../../types/app'
import { formatDuration } from '../../../../components/formatDuration'
import { cycleDurationSeconds, cycleProgress, cycleSecondsLeft } from './factoryPanelModel'

const statusLabel: Record<StationFactoryJobStatus, string> = {
  running: 'Running',
  blocked: 'Blocked',
  completed: 'Batch complete',
}

const statusClassName: Record<StationFactoryJobStatus, string> = {
  running: 'bg-teal-800/70 text-teal-50',
  blocked: 'bg-amber-800/70 text-amber-50',
  completed: 'bg-sky-800/70 text-sky-50',
}

type FactoryJobCardProps = {
  job: FactoryJobRow | null
  /** The time the cycle progress is drawn for, in milliseconds since the epoch. */
  nowMs: number
  isActionPending: boolean
  onStop: () => void
}

/**
 * The building's current job: its blueprint, status, mode and cycle count, the progress of the
 * running cycle from `cycleStartedAt` to `cycleFinishAt`, and the button that stops it (or clears
 * a completed batch). Without a job it says the factory is idle.
 */
export function FactoryJobCard({ job, nowMs, isActionPending, onStop }: FactoryJobCardProps) {
  const { blueprints } = useCatalog()

  if (job === null) {
    return (
      <section
        aria-label="Current job"
        className="rounded-md border border-slate-400/30 bg-slate-900/55 p-3 text-sm text-slate-300"
      >
        <p className="m-0">Idle: no blueprint is running.</p>
      </section>
    )
  }

  const durationSeconds = cycleDurationSeconds(job)
  const secondsLeft = cycleSecondsLeft(job, nowMs)

  return (
    <section
      aria-label="Current job"
      className="grid gap-2 rounded-md border border-slate-400/30 bg-slate-900/55 p-3 text-sm text-slate-100"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-sky-100">{blueprints.name(job.blueprintId)}</span>
        <span className={`rounded px-2 py-0.5 text-xs ${statusClassName[job.status]}`}>
          {statusLabel[job.status]}
        </span>
      </div>

      <p className="m-0 text-xs text-slate-300">
        {job.targetCycles === null
          ? `Continuous: ${job.cyclesCompleted} cycles completed`
          : `Batch: ${job.cyclesCompleted} of ${job.targetCycles} cycles completed`}
      </p>

      {job.status === 'running' ? (
        <>
          <ProgressBar
            progress={cycleProgress(job, nowMs)}
            colorClassName="bg-teal-400"
            label="Cycle progress"
          />
          <p className="m-0 text-xs text-slate-300">
            {durationSeconds === null ? null : `Cycle time: ${formatDuration(durationSeconds)}`}
            {secondsLeft === null ? null : `, ends in ${formatDuration(secondsLeft)}`}
          </p>
        </>
      ) : null}

      <button
        type="button"
        disabled={isActionPending}
        className="rounded-md border border-slate-300/35 bg-slate-800/75 px-3 py-2 text-sm text-slate-100 transition hover:bg-slate-700/80 disabled:cursor-not-allowed disabled:opacity-60"
        onClick={onStop}
      >
        {job.status === 'completed' ? 'Clear job' : 'Stop production'}
      </button>
      {job.status === 'running' ? (
        <p className="m-0 text-xs text-slate-400">
          Stopping returns the inputs of the running cycle.
        </p>
      ) : null}
    </section>
  )
}
