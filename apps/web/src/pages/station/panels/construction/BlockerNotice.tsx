import { useCatalog } from '../../../../features/catalog/useCatalog'
import type { ConstructionBlocker } from './constructionOrder'

/** Nothing for missing resources, which the cost list shows line by line. */
export function BlockerNotice({ blocker }: { blocker: ConstructionBlocker }) {
  const { buildings } = useCatalog()

  if (blocker.kind === 'prerequisites_not_met') {
    return (
      <div className="flex gap-1 text-xs text-amber-200">
        <p className="m-0">Requires:</p>
        <ul aria-label="Unmet prerequisites" className="m-0 grid list-none gap-0.5 p-0">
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

  if (blocker.kind === 'queue_full') {
    return (
      <p className="m-0 text-xs text-amber-200">
        Construction queue full: {blocker.capacity} jobs wait already.
      </p>
    )
  }

  return null
}
