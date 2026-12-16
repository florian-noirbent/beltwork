import { useNowMs } from '../../../../hooks/useNowMs'
import type { BuildingRow } from '../../../../types/app'
import { constructionJobProgress, formatConstructionDuration } from './constructionOrder'

/** Milliseconds between two redraws of the countdown. */
const COUNTDOWN_TICK_MS = 250

type ConstructionProgressProps = {
  building: Pick<BuildingRow, 'status' | 'upgradeStartedAt' | 'upgradeFinishAt'>
  /** The level the building is reaching. */
  targetLevel: number
  /** Cancels the running construction or upgrade. */
  onCancel: () => void
  /** Disables the cancel button, while a station action is pending. */
  isCancelDisabled: boolean
}

/**
 * The running construction or upgrade of a building: the level it reaches, a progress bar and a
 * countdown to its finish, advanced four times a second, and a cancel button that says the full
 * cost comes back. Once the finish is past it hides the button, since the API answers a cancel
 * after the finish with `409 construction_not_running`, and waits for the snapshot that applies
 * the job, which `useStationState` reloads at the finish time.
 */
export function ConstructionProgress({
  building,
  targetLevel,
  onCancel,
  isCancelDisabled,
}: ConstructionProgressProps) {
  const nowMs = useNowMs(building.status !== 'idle', COUNTDOWN_TICK_MS)
  const jobProgress = constructionJobProgress(building, nowMs)
  const isConstructing = building.status === 'constructing'
  const title = isConstructing ? 'Under construction' : `Upgrading to level ${targetLevel}`
  const isFinishing = jobProgress !== null && jobProgress.remainingMs <= 0

  return (
    <section
      aria-label="Construction progress"
      className="grid gap-2 rounded-md border border-amber-300/40 bg-amber-950/30 p-3 text-sm text-amber-100"
    >
      <p className="m-0 font-medium">{title}</p>
      {jobProgress ? (
        <>
          <div
            role="progressbar"
            aria-label={title}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.floor(jobProgress.progress * 100)}
            className="h-2 overflow-hidden rounded-full bg-slate-800"
          >
            <div
              className="h-full bg-amber-300"
              style={{ width: `${jobProgress.progress * 100}%` }}
            />
          </div>
          <p className="m-0 text-xs">
            {isFinishing
              ? 'Finishing...'
              : `Time left: ${formatConstructionDuration(jobProgress.remainingMs / 1000)}`}
          </p>
        </>
      ) : null}
      {isFinishing ? null : (
        <>
          <p className="m-0 text-xs text-amber-200/80">
            Cancelling gives the full cost back to the station.
          </p>
          <button
            type="button"
            disabled={isCancelDisabled}
            className="rounded-md border border-amber-300/40 bg-slate-800/75 px-3 py-2 text-sm text-amber-100 transition hover:bg-slate-700/80 disabled:cursor-not-allowed disabled:opacity-60"
            onClick={onCancel}
          >
            {isConstructing ? 'Cancel construction' : 'Cancel upgrade'}
          </button>
        </>
      )}
    </section>
  )
}
