import { levelEffectLine } from '../../../../components/station/stationStatusModel'
import type { BuildingLevelEffectRow } from '../../../../types/app'

type LevelEffectListProps = {
  /** The effects of a next level, from the snapshot. */
  effects: BuildingLevelEffectRow[]
}

/**
 * What a next level changes for the station's constraints (roadmap item `P4-06`): each stat the
 * building gives, at its current level and at the next one, such as `Power generation (with
 * water): 120 kW -> 153.6 kW`. It renders nothing for a building that gives none.
 */
export function LevelEffectList({ effects }: LevelEffectListProps) {
  if (effects.length === 0) {
    return null
  }

  return (
    <ul aria-label="Effect of the next level" className="m-0 grid list-none gap-0.5 p-0 text-xs">
      {effects.map(levelEffectLine).map((line) => (
        <li key={line.kind} className="text-slate-300">
          {line.label}:{' '}
          <span className="text-slate-100">
            {line.current} {'->'} {line.next}
          </span>
        </li>
      ))}
    </ul>
  )
}
