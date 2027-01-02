import { t } from '@lingui/core/macro'
import { levelEffectLine } from '../../../../components/station/stationStatusModel'
import type { BuildingLevelEffectRow } from '../../../../types/app'

type LevelEffectListProps = {
  effects: BuildingLevelEffectRow[]
}

/** Renders nothing for a building that gives no stat. */
export function LevelEffectList({ effects }: LevelEffectListProps) {
  if (effects.length === 0) {
    return null
  }

  return (
    <ul aria-label={t`Effect of the next level`} className="m-0 grid list-none gap-0.5 p-0 text-xs">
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
