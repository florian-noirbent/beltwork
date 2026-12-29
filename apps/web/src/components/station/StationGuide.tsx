import { useState } from 'react'
import { UiIcon } from '../icons/UiIcon'
import { useStationGuide } from '../../features/objectives/useStationGuide'
import {
  isObjectiveDone,
  type StationGuide as Guide,
} from '../../features/objectives/objectivesModel'

type StationGuideViewProps = {
  guide: Guide
}

/** The first session, then the way to the contracts. It blocks nothing and can be folded away. */
export function StationGuideView({ guide }: StationGuideViewProps) {
  const [isOpen, setIsOpen] = useState(true)
  const total = guide.objectives.length

  return (
    <section
      aria-label={guide.title}
      className="mt-5 rounded-2xl border border-slate-300/10 bg-slate-900/40 p-3"
    >
      <details open={isOpen} onToggle={(event) => setIsOpen(event.currentTarget.open)}>
        <summary className="cursor-pointer text-sm font-medium text-slate-100 marker:text-sky-300">
          {guide.title}: {guide.doneCount} of {total} done
        </summary>
        <div aria-hidden="true" className="mt-2 h-1 overflow-hidden rounded-full bg-slate-800/80">
          <div
            className="h-full rounded-full bg-gradient-to-r from-sky-500 to-emerald-300 transition-[width] duration-700 ease-out-soft"
            style={{ width: `${total === 0 ? 0 : (guide.doneCount / total) * 100}%` }}
          />
        </div>
        <ol className="mt-3 grid gap-1.5 text-sm">
          {guide.objectives.map((objective) => {
            const isDone = isObjectiveDone(objective)
            const isNext = objective.id === guide.next?.id
            return (
              <li
                key={objective.id}
                aria-current={isNext ? 'step' : undefined}
                className={`grid grid-cols-[auto_1fr] gap-x-2 ${isDone ? 'text-slate-400' : isNext ? 'text-sky-50' : 'text-slate-300'}`}
              >
                <span
                  aria-hidden="true"
                  className={`mt-0.5 grid size-4 place-items-center rounded-full border transition ${isDone ? 'border-emerald-400/50 bg-emerald-400/15 text-emerald-300' : isNext ? 'border-sky-300/70 shadow-[0_0_8px_rgb(91_224_230/0.5)]' : 'border-slate-500/50'}`}
                >
                  {isDone ? <UiIcon name="check" className="size-2.5" /> : null}
                </span>
                <span className={isDone ? 'line-through' : undefined}>{objective.title}</span>
                <span className="sr-only">{isDone ? ' (done)' : ''}</span>
                {isNext ? (
                  <p className="col-start-2 mt-1 rounded-lg bg-sky-400/6 px-2 py-1.5 text-xs leading-5 text-slate-300">
                    {objective.hint}
                  </p>
                ) : null}
              </li>
            )
          })}
        </ol>
      </details>
    </section>
  )
}

export function StationGuide() {
  const guide = useStationGuide()
  // The key opens the second list even when the player folded the first.
  return guide === null ? null : <StationGuideView key={guide.title} guide={guide} />
}
