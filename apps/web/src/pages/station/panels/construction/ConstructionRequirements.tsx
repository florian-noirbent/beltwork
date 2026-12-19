import { useCatalog } from '../../../../features/catalog/useCatalog'
import { CostList } from './CostList'
import {
  formatConstructionDuration,
  type ConstructionBlocker,
  type ConstructionOrderAssessment,
} from './constructionOrder'

type ConstructionRequirementsProps = {
  /** Whole seconds the construction or upgrade takes. */
  durationSec: number
  assessment: ConstructionOrderAssessment
}

/**
 * What ordering one construction level takes: its cost with the owned amounts, its duration, and
 * each reason it cannot be ordered now (unmet prerequisites, the life support gate, a busy queue).
 * Missing resources show in the cost list itself.
 */
export function ConstructionRequirements({
  durationSec,
  assessment,
}: ConstructionRequirementsProps) {
  return (
    <div className="grid gap-2">
      <CostList lines={assessment.costLines} />
      <p className="m-0 text-xs text-slate-300">
        Duration: <span className="text-slate-100">{formatConstructionDuration(durationSec)}</span>
      </p>
      {assessment.blockers.map((blocker) => (
        <BlockerNotice key={blocker.kind} blocker={blocker} />
      ))}
    </div>
  )
}

function BlockerNotice({ blocker }: { blocker: ConstructionBlocker }) {
  const { buildings } = useCatalog()

  if (blocker.kind === 'prerequisites_not_met') {
    return (
      <div className="text-xs text-amber-200">
        <p className="m-0">Requires:</p>
        <ul aria-label="Unmet prerequisites" className="m-0 grid list-none gap-0.5 p-0 pl-2">
          {blocker.prerequisites.map((prerequisite) => (
            <li key={prerequisite.buildingType}>
              {buildings.name(prerequisite.buildingType)} level {prerequisite.level} (current:{' '}
              {prerequisite.currentLevel})
            </li>
          ))}
        </ul>
      </div>
    )
  }

  if (blocker.kind === 'life_support_gate') {
    return (
      <p className="m-0 text-xs text-amber-200">
        Life support allows factories up to level {blocker.allowedLevel}: upgrade{' '}
        {buildings.name('life_support')} first.
      </p>
    )
  }

  if (blocker.kind === 'queue_busy') {
    const action = blocker.runningJob.status === 'constructing' ? 'under construction' : 'upgrading'
    return (
      <p className="m-0 text-xs text-amber-200">
        Construction queue busy: {buildings.name(blocker.runningJob.type)} is {action}.
      </p>
    )
  }

  return <p className="m-0 text-xs text-rose-300">Not enough resources.</p>
}
