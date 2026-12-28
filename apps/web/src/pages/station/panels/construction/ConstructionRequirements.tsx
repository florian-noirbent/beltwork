import { BlockerNotice } from './BlockerNotice'
import { CostList } from './CostList'
import { formatConstructionDuration, type ConstructionOrderAssessment } from './constructionOrder'

type ConstructionRequirementsProps = {
  durationSec: number
  assessment: ConstructionOrderAssessment
}

/** Missing resources show in the cost list itself. */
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
