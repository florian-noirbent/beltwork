import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useCatalog } from '../../../../features/catalog/useCatalog'
import type { ConstructionBlocker } from './constructionOrder'

/** Nothing for missing resources, which the cost list shows line by line. */
export function BlockerNotice({ blocker }: { blocker: ConstructionBlocker }) {
  const { buildings } = useCatalog()

  if (blocker.kind === 'prerequisites_not_met') {
    return (
      <div className="flex gap-1 text-xs text-amber-200">
        <p className="m-0">
          <Trans>Requires:</Trans>
        </p>
        <ul aria-label={t`Unmet prerequisites`} className="m-0 grid list-none gap-0.5 p-0">
          {blocker.prerequisites.map((prerequisite) => (
            <li key={prerequisite.buildingType}>
              <Trans>
                {buildings.name(prerequisite.buildingType)} level {prerequisite.level} (current:{' '}
                {prerequisite.currentLevel})
              </Trans>
            </li>
          ))}
        </ul>
      </div>
    )
  }

  if (blocker.kind === 'life_support_gate') {
    return (
      <p className="m-0 text-xs text-amber-200">
        <Trans>
          Life support allows factories up to level {blocker.allowedLevel}: upgrade{' '}
          {buildings.name('life_support')} first.
        </Trans>
      </p>
    )
  }

  if (blocker.kind === 'queue_busy') {
    const name = buildings.name(blocker.runningJob.type)
    return (
      <p className="m-0 text-xs text-amber-200">
        {blocker.runningJob.status === 'constructing'
          ? t`Construction queue busy: ${name} is under construction.`
          : t`Construction queue busy: ${name} is upgrading.`}
      </p>
    )
  }

  if (blocker.kind === 'queue_full') {
    return (
      <p className="m-0 text-xs text-amber-200">
        <Trans>Construction queue full: {blocker.capacity} jobs wait already.</Trans>
      </p>
    )
  }

  return null
}
