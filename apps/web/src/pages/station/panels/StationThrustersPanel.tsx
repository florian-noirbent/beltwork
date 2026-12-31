import { useCatalog } from '../../../features/catalog/useCatalog'
import { useStation } from '../../../features/station/useStation'
import type { StationDrift } from '../../../types/app'
import { useOwnCourseText } from '../../map/useOwnCourseText'
import { formatUnits } from '../../market/marketFormat'
import { BuildingPanelShell } from './BuildingPanelShell'
import type { BuildingPanelProps } from './types'

const MS_PER_HOUR = 3_600_000
const MILLIONTHS_PER_UNIT = 1_000_000

export function StationThrustersPanel({ data, context }: BuildingPanelProps) {
  const course = useOwnCourseText()
  const { drift } = useStation()
  return (
    <BuildingPanelShell data={data} context={context} showGoToMap={data.level >= 1}>
      <section
        aria-labelledby="move-station-title"
        className="grid gap-2 rounded-md border border-sky-300/30 bg-slate-900/55 p-3 text-sm text-slate-200"
      >
        <h3 id="move-station-title" className="m-0 text-sm font-semibold text-sky-100">
          How to move your station
        </h3>
        {course === null ? null : <p className="m-0 text-sky-100">{course}.</p>}
        {data.level < 1 ? (
          <p className="m-0 text-amber-100">You can do this once the construction is finished.</p>
        ) : null}
        <ol className="m-0 grid list-decimal gap-1 pl-5">
          <li>Open the map.</li>
          <li>Press on your station and hold.</li>
          <li>Drag it to where you want to go, and let go. It sets off at once.</li>
        </ol>
        <p className="m-0">
          While you drag, the map shows how long the trip takes and what it uses. To change course,
          drag the station again. To stop, drag it away and back onto itself.
        </p>
        {drift === null ? null : <DriftFigures drift={drift} />}
      </section>
    </BuildingPanelShell>
  )
}

function DriftFigures({ drift }: { drift: StationDrift }) {
  const { resources } = useCatalog()
  return (
    <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
      <dt className="text-slate-300">Speed</dt>
      <dd className="m-0">{formatUnits(drift.speedUnitsPerHour)} units per hour</dd>
      <dt className="text-slate-300">Longest trip</dt>
      <dd className="m-0">{formatUnits(drift.reachUnits)} units at a time</dd>
      {drift.consumes.map(({ resourceKey, rateMillionthsPerMs }) => (
        <div key={resourceKey} className="contents">
          <dt className="text-slate-300">{resources.name(resourceKey)}</dt>
          <dd className="m-0">
            {((rateMillionthsPerMs * MS_PER_HOUR) / MILLIONTHS_PER_UNIT).toLocaleString('en-US')}{' '}
            per hour while it moves
          </dd>
        </div>
      ))}
    </dl>
  )
}
