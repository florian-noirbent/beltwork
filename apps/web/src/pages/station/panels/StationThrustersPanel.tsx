import { Trans } from '@lingui/react/macro'
import { Fragment } from 'react'
import { burnRateUnitsPerHour } from '../../../components/station/stationStatusModel'
import { useCatalog } from '../../../features/catalog/useCatalog'
import { useStation } from '../../../features/station/useStation'
import type { StationDrift } from '../../../types/app'
import { useOwnCourseText } from '../../map/useOwnCourseText'
import { formatUnits } from '../../market/marketFormat'
import { BuildingPanelShell } from './BuildingPanelShell'
import type { BuildingPanelProps } from './types'
import { numberFormat } from '../../../i18n/format'

const rateFormat = numberFormat({ maximumFractionDigits: 1 })

export function StationThrustersPanel({ data, context }: BuildingPanelProps) {
  const course = useOwnCourseText()
  const { drift } = useStation()
  return (
    <BuildingPanelShell data={data} context={context} showGoToMap={data.level >= 1}>
      <section
        aria-labelledby="move-station-title"
        className="grid gap-2 rounded-md border border-sky-300/30 bg-slate-900/55 p-3 text-sm text-slate-200"
      >
        <h4 id="move-station-title" className="m-0 text-sm font-semibold text-sky-100">
          <Trans>How to move your station</Trans>
        </h4>
        {course === null ? null : <p className="m-0 text-sky-100">{course}.</p>}
        {data.level < 1 ? (
          <p className="m-0 text-amber-100">
            <Trans>You can do this once the construction is finished.</Trans>
          </p>
        ) : null}
        <ol className="m-0 grid list-decimal gap-1 pl-5">
          <li>
            <Trans>Open the map.</Trans>
          </li>
          <li>
            <Trans>
              Press on your station and, without letting go, drag it to where you want to go.
            </Trans>
          </li>
          <li>
            <Trans>Let go. It sets off at once.</Trans>
          </li>
        </ol>
        <p className="m-0">
          <Trans>
            While you drag, the map shows how long the trip takes and what it uses. To change
            course, drag the station again. To stop, drag it away and back onto itself. Without
            water it waits where it is, and goes on when some comes in.
          </Trans>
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
      <dt className="text-slate-300">
        <Trans>Speed</Trans>
      </dt>
      <dd className="m-0">
        <Trans>{formatUnits(drift.speedUnitsPerHour)} units per hour</Trans>
      </dd>
      <dt className="text-slate-300">
        <Trans>Longest trip</Trans>
      </dt>
      <dd className="m-0">
        <Trans>{formatUnits(drift.reachUnits)} units at a time</Trans>
      </dd>
      {drift.consumes.map(({ resourceKey, rateMillionthsPerMs }) => (
        <Fragment key={resourceKey}>
          <dt className="text-slate-300">{resources.name(resourceKey)}</dt>
          <dd className="m-0">
            <Trans>
              {rateFormat.format(burnRateUnitsPerHour(rateMillionthsPerMs))} per hour while it moves
            </Trans>
          </dd>
        </Fragment>
      ))}
    </dl>
  )
}
