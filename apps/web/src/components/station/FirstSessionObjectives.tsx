import { useState } from 'react'
import { UiIcon } from '../icons/UiIcon'
import { useObjectives } from '../../features/objectives/useObjectives'
import { isObjectiveDone, type ObjectivesSummary } from '../../features/objectives/objectivesModel'

type FirstSessionObjectivesViewProps = {
  summary: ObjectivesSummary
}

/**
 * The guided first session in the shell (roadmap item `P8-01`): every objective with whether it
 * is done, and the hint of the next one. It blocks nothing and can be folded away.
 */
export function FirstSessionObjectivesView({ summary }: FirstSessionObjectivesViewProps) {
  const [isOpen, setIsOpen] = useState(true)
  const total = summary.objectives.length

  return (
    <section
      aria-label="First session"
      className="mt-5 rounded-2xl border border-slate-300/10 bg-slate-900/40 p-3"
    >
      <details open={isOpen} onToggle={(event) => setIsOpen(event.currentTarget.open)}>
        <summary className="cursor-pointer text-sm font-medium text-slate-100 marker:text-sky-300">
          First session: {summary.doneCount} of {total} done
        </summary>
        {summary.next === null ? (
          <p className="mt-2 text-sm text-slate-300">
            Every objective is done. Keep upgrading the station.
          </p>
        ) : null}
        <div aria-hidden="true" className="mt-2 h-1 overflow-hidden rounded-full bg-slate-800/80">
          <div
            className="h-full rounded-full bg-gradient-to-r from-sky-500 to-emerald-300 transition-[width] duration-700 ease-out-soft"
            style={{ width: `${total === 0 ? 0 : (summary.doneCount / total) * 100}%` }}
          />
        </div>
        <ol className="mt-3 grid gap-1.5 text-sm">
          {summary.objectives.map((objective) => {
            const isDone = isObjectiveDone(objective)
            const isNext = objective.id === summary.next?.id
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

/**
 * Loads the objectives of the guided first session and shows them, once loaded
 * (`useObjectives`). Until the first load succeeds it renders nothing.
 */
export function FirstSessionObjectives() {
  const summary = useObjectives()
  return summary === null ? null : <FirstSessionObjectivesView summary={summary} />
}
