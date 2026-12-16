import type { PanelFigure } from './stationPanelFigures'

type PanelFigureListProps = {
  /** The heading of the figures, such as `Power`; also the list's accessible name. */
  title: string
  figures: PanelFigure[]
}

/** A titled list of the figures of a building panel, a warning figure in amber. */
export function PanelFigureList({ title, figures }: PanelFigureListProps) {
  return (
    <section
      aria-label={title}
      className="grid gap-1 rounded-md border border-slate-400/30 bg-slate-900/55 p-3 text-sm text-slate-100"
    >
      <p className="m-0 text-slate-200">{title}</p>
      <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
        {figures.map((figure) => (
          <div key={figure.label} className="contents">
            <dt className="text-slate-300">{figure.label}</dt>
            <dd className={`m-0 ${figure.warning ? 'text-amber-200' : 'text-slate-100'}`}>
              {figure.value}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
