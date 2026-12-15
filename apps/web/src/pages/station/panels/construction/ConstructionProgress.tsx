import { useNowMs } from '../../../../hooks/useNowMs'
import type { BuildingRow } from '../../../../types/app'
import { constructionJobProgress, formatConstructionDuration } from './constructionOrder'

/** Milliseconds between two redraws of the countdown. */
const COUNTDOWN_TICK_MS = 250

type ConstructionProgressProps = {
  building: Pick<BuildingRow, 'status' | 'upgradeStartedAt' | 'upgradeFinishAt'>
  /** The level the building is reaching. */
  targetLevel: number
}

/**
 * The running construction or upgrade of a building: the level it reaches, a progress bar and a
 * countdown to its finish, advanced four times a second. Once the finish is past it waits for the
 * snapshot that applies it, which `useStationState` reloads at the finish time.
 */
export function ConstructionProgress({ building, targetLevel }: ConstructionProgressProps) {
  const nowMs = useNowMs(building.status !== 'idle', COUNTDOWN_TICK_MS)
  const jobProgress = constructionJobProgress(building, nowMs)
  const title =
    building.status === 'constructing' ? 'Under construction' : `Upgrading to level ${targetLevel}`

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
            {jobProgress.remainingMs > 0
              ? `Time left: ${formatConstructionDuration(jobProgress.remainingMs / 1000)}`
              : 'Finishing...'}
          </p>
        </>
      ) : null}
    </section>
  )
}
