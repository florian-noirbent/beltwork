import { useOwnCourseText } from '../../map/useOwnCourseText'
import { BuildingPanelShell } from './BuildingPanelShell'
import type { BuildingPanelProps } from './types'

export function StationThrustersPanel({ data, context }: BuildingPanelProps) {
  const course = useOwnCourseText()
  const isBuilt = data.level >= 1
  return (
    <BuildingPanelShell data={data} context={context} showGoToMap={isBuilt}>
      {isBuilt ? (
        <p className="m-0 text-sm text-slate-300">
          {course === null ? null : <span className="block text-sky-100">{course}.</span>}
          Drag your station on the map to where it should drift. Drop it on itself to park it.
        </p>
      ) : null}
    </BuildingPanelShell>
  )
}
