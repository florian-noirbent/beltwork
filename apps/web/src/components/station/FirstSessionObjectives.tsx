import { useState } from 'react'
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
    <section aria-label="First session" className="mt-4 rounded-md border border-slate-300/20 p-3">
      <details open={isOpen} onToggle={(event) => setIsOpen(event.currentTarget.open)}>
        <summary className="cursor-pointer text-sm text-sky-100">
          First session: {summary.doneCount} of {total} done
        </summary>
        {summary.next === null ? (
          <p className="mt-2 text-sm text-slate-300">
            Every objective is done. Keep upgrading the station.
          </p>
        ) : null}
        <ol className="mt-2 grid gap-1.5 text-sm">
          {summary.objectives.map((objective) => {
            const isDone = isObjectiveDone(objective)
            const isNext = objective.id === summary.next?.id
            return (
              <li
                key={objective.id}
                aria-current={isNext ? 'step' : undefined}
                className={isDone ? 'text-slate-400' : isNext ? 'text-sky-100' : 'text-slate-200'}
              >
                <span aria-hidden="true">{isDone ? '[x] ' : '[ ] '}</span>
                <span className={isDone ? 'line-through' : undefined}>{objective.title}</span>
                <span className="sr-only">{isDone ? ' (done)' : ''}</span>
                {isNext ? (
                  <p className="mt-1 text-xs leading-5 text-slate-300">{objective.hint}</p>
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
