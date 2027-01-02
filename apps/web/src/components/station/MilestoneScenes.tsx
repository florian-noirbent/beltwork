import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import type { Objective } from '@beltwork/contracts'
import { Link } from 'react-router-dom'
import { CONTRACTS_PATH } from '../../features/contracts/contractLinks'
import { isObjectiveDone, type StationGuide } from '../../features/objectives/objectivesModel'
import { useStationGuide } from '../../features/objectives/useStationGuide'
import { BigMoment } from '../effects/BigMoment'
import { DrawnTick } from '../effects/DrawnTick'
import { ProgressRing } from '../effects/ProgressRing'
import { UiIcon } from '../icons/UiIcon'
import { stationButtonClassName, stationSecondaryButtonClassName } from '../styles'

/** The full-screen moments of the guide: the end of the first session, and the contracts. */
export function MilestoneScenes() {
  const { scene, closeScene } = useStationGuide()
  if (scene === null) {
    return null
  }
  return scene.kind === 'session' ? (
    <SessionScene goals={scene.goals} nextGuide={scene.nextGuide} onClose={closeScene} />
  ) : (
    <ContractsScene onClose={closeScene} />
  )
}

type SessionSceneProps = {
  goals: readonly Objective[]
  nextGuide: StationGuide | null
  onClose: () => void
}

function SessionScene({ goals, nextGuide, onClose }: SessionSceneProps) {
  return (
    <BigMoment
      eyebrow={t`${goals.length} of ${goals.length} goals`}
      title={t`First session complete`}
      moment="session.completed"
      onClose={onClose}
      picture={
        <span className="relative grid size-24 place-items-center">
          <ProgressRing share={1} className="absolute inset-0 text-emerald-300" />
          <DrawnTick className="size-12 text-emerald-200" />
        </span>
      }
    >
      <p className="relative m-0 animate-rise-in text-sm text-slate-200 [animation-delay:300ms]">
        <Trans>Your station mines, refines, builds and trades.</Trans>
      </p>
      {nextGuide === null ? null : <NextList guide={nextGuide} />}
      <button
        type="button"
        onClick={onClose}
        className={`${stationButtonClassName} relative min-w-40`}
      >
        <Trans>Continue</Trans>
      </button>
    </BigMoment>
  )
}

/** The list that takes the place of the first session in the menu. */
function NextList({ guide }: { guide: StationGuide }) {
  return (
    // It opens under the title a moment later, so that the title is read first. Its place is kept
    // from the start, so that the button under it never moves.
    <section
      aria-label={t`Next: ${guide.title}`}
      className="relative w-full animate-reveal-down rounded-2xl border border-sky-300/25 bg-slate-950/60 p-4 text-left [animation-delay:900ms]"
    >
      <h3 className="m-0 text-sm font-medium text-sky-100">
        <Trans>Next: {guide.title}</Trans>
      </h3>
      <ol className="mt-2 mb-0 grid list-none gap-1.5 p-0 text-sm text-slate-200">
        {guide.objectives.map((step) => (
          <li key={step.id} className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="grid size-4 shrink-0 place-items-center rounded-full border border-slate-400/50 text-emerald-300"
            >
              {isObjectiveDone(step) ? <UiIcon name="check" className="size-2.5" /> : null}
            </span>
            {step.title}
            {isObjectiveDone(step) ? (
              <span className="sr-only">
                {' '}
                <Trans>(done)</Trans>
              </span>
            ) : null}
          </li>
        ))}
      </ol>
    </section>
  )
}

function ContractsScene({ onClose }: { onClose: () => void }) {
  return (
    <BigMoment
      eyebrow={t`New on the menu`}
      title={t`Contracts unlocked`}
      moment="contracts.unlocked"
      onClose={onClose}
      picture={
        <span className="grid size-24 place-items-center rounded-3xl border border-amber-300/50 bg-slate-950/70 text-amber-200 shadow-[0_0_50px_rgb(242_182_94/0.45)]">
          <UiIcon name="contracts" className="size-12" />
        </span>
      }
    >
      <p className="relative m-0 animate-rise-in text-sm text-slate-200 [animation-delay:300ms]">
        <Trans>Every week Mars and the Moon pay for the advanced components you deliver.</Trans>
      </p>
      <footer className="relative flex animate-rise-in flex-wrap justify-center gap-3 [animation-delay:420ms]">
        <button type="button" onClick={onClose} className={stationSecondaryButtonClassName}>
          <Trans>Later</Trans>
        </button>
        <Link to={CONTRACTS_PATH} onClick={onClose} className={stationButtonClassName}>
          <Trans>Open Contracts</Trans>
        </Link>
      </footer>
    </BigMoment>
  )
}
