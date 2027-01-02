import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useState } from 'react'
import { useIsOnScreen } from '../../hooks/useIsOnScreen'
import { StartNowButton } from './StartNowButton'
import { StationShowcaseCanvas } from './StationShowcaseCanvas'
import { showcaseStages } from './showcaseStation'
import type { StartNow } from './useStartNow'
import { useStageView } from './useStageView'

export function LandingHero({ startNow }: { startNow: StartNow }) {
  const [stage, setStage] = useState(showcaseStages[showcaseStages.length - 1])
  const { canvasAreaRef, stageRef, view } = useStageView()
  const isOnScreen = useIsOnScreen(canvasAreaRef)

  return (
    <section
      ref={canvasAreaRef}
      aria-labelledby="landing-title"
      className="relative isolate overflow-hidden bg-ink-base"
    >
      {view ? <StationShowcaseCanvas {...view} stage={stage} isAnimated={isOnScreen} /> : null}
      {/* Keeps the text readable when an asteroid drifts behind it, and joins the next section. */}
      <div
        aria-hidden="true"
        className="absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-ink-base from-60% to-transparent opacity-80 lg:inset-y-0 lg:right-1/2 lg:h-auto lg:bg-gradient-to-r"
      />
      <div
        aria-hidden="true"
        className="absolute inset-x-0 bottom-0 h-32 bg-gradient-to-b from-transparent to-ink-base"
      />

      <div className="relative mx-auto grid max-w-[88rem] items-center gap-x-6 gap-y-8 px-5 pt-34 pb-12 sm:pt-28 md:px-10 lg:min-h-[min(56rem,100svh)] lg:grid-cols-[minmax(0,5fr)_minmax(0,8fr)] lg:pt-24">
        <div className="max-w-xl">
          <h1
            id="landing-title"
            className="m-0 text-4xl leading-[1.05] font-semibold text-balance text-slate-50 sm:text-5xl xl:text-6xl"
          >
            <Trans>Run a trading station in the asteroid belt</Trans>
          </h1>
          <p className="mt-5 mb-0 max-w-lg text-lg leading-relaxed text-pretty text-slate-200">
            <Trans>
              Beltwork is an online game you play in the browser, a few minutes at a time. Send rigs
              to mine, turn the ore into parts, and sell them to Mars and the Moon. Your station
              keeps working while you are away.
            </Trans>
          </p>
          <div className="mt-8">
            <StartNowButton startNow={startNow} />
          </div>
        </div>

        <div className="grid gap-4">
          <div ref={stageRef} className="-mx-3 aspect-[3/2] lg:mx-0 lg:-mr-6" />
          <div className="grid justify-items-center gap-2">
            <div
              role="group"
              aria-label={t`Example station`}
              className="bw-glass flex rounded-full p-1"
            >
              {showcaseStages.map((candidate) => (
                <button
                  key={candidate.id}
                  type="button"
                  aria-pressed={candidate.id === stage.id}
                  onClick={() => setStage(candidate)}
                  className="min-h-11 cursor-pointer rounded-full px-4 text-sm text-slate-200 transition-colors duration-200 hover:text-slate-50 aria-pressed:bg-slate-700 aria-pressed:text-slate-50"
                >
                  {candidate.label}
                </button>
              ))}
            </div>
            <p aria-live="polite" className="m-0 text-center text-sm text-slate-300">
              {stage.description}
            </p>
          </div>
        </div>
      </div>
    </section>
  )
}
