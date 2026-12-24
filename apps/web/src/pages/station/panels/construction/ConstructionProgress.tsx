import { useState } from 'react'
import { useNowMs } from '../../../../hooks/useNowMs'
import type { BuildingRow } from '../../../../types/app'
import { constructionJobProgress, formatConstructionDuration } from './constructionOrder'

const COUNTDOWN_TICK_MS = 250

/** `kept` once the player chose to keep the job. */
type CancelStep = 'idle' | 'asking' | 'kept'

const cancelButtonClassName =
  'rounded-md border border-amber-300/40 bg-slate-800/75 px-3 py-2 text-sm text-amber-100 transition hover:bg-slate-700/80 disabled:cursor-not-allowed disabled:opacity-60'

type ConstructionProgressProps = {
  building: Pick<BuildingRow, 'status' | 'upgradeStartedAt' | 'upgradeFinishAt'>
  /** The level the building is reaching. */
  targetLevel: number
  onCancel: () => void
  isCancelDisabled: boolean
}

/**
 * The cancel button asks for a confirmation first, since the time already spent is lost. Once the
 * finish is past, the API would refuse a cancel, so the countdown and the button are hidden until
 * the snapshot that applies the job arrives.
 */
export function ConstructionProgress({
  building,
  targetLevel,
  onCancel,
  isCancelDisabled,
}: ConstructionProgressProps) {
  const [cancelStep, setCancelStep] = useState<CancelStep>('idle')
  const nowMs = useNowMs(building.status !== 'idle', COUNTDOWN_TICK_MS)
  const jobProgress = constructionJobProgress(building, nowMs)
  const isConstructing = building.status === 'constructing'
  const title = isConstructing ? 'Under construction' : `Upgrading to level ${targetLevel}`
  const jobName = isConstructing ? 'construction' : 'upgrade'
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
      {isFinishing ? null : cancelStep === 'asking' ? (
        <div role="group" aria-label={`Cancel this ${jobName}?`} className="grid gap-2">
          <p className="m-0 font-medium">Cancel this {jobName}?</p>
          <p className="m-0 text-xs text-amber-200/80">
            The station gets the full cost back, but the time already spent is lost.
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              autoFocus
              className={cancelButtonClassName}
              onClick={() => setCancelStep('kept')}
            >
              Keep {jobName}
            </button>
            <button
              type="button"
              disabled={isCancelDisabled}
              className={cancelButtonClassName}
              onClick={() => {
                setCancelStep('idle')
                onCancel()
              }}
            >
              Yes, cancel
            </button>
          </div>
        </div>
      ) : (
        <>
          <p className="m-0 text-xs text-amber-200/80">
            Cancelling gives the full cost back to the station.
          </p>
          <button
            type="button"
            autoFocus={cancelStep === 'kept'}
            disabled={isCancelDisabled}
            className={cancelButtonClassName}
            onClick={() => setCancelStep('asking')}
          >
            Cancel {jobName}
          </button>
        </>
      )}
    </section>
  )
}
