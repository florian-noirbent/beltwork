import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { burnRateUnitsPerHour } from '../../../../components/station/stationStatusModel'
import { useCatalog } from '../../../../features/catalog/useCatalog'
import { useNowMs } from '../../../../hooks/useNowMs'
import type { BurnedResourceRow } from '../../../../types/app'
import { formatConstructionDuration } from '../construction/constructionOrder'
import { numberFormat } from '../../../../i18n/format'

const DRY_COUNTDOWN_TICK_MS = 1_000

const unitsPerHourFormat = numberFormat({ maximumFractionDigits: 1 })

type BurnedResourceListProps = {
  resources: BurnedResourceRow[]
}

/**
 * What the station burns continuously (ADR-0007, section 6). Renders nothing when nothing burns.
 */
export function BurnedResourceList({ resources }: BurnedResourceListProps) {
  const { resources: catalogResources } = useCatalog()
  const nowMs = useNowMs(resources.length > 0, DRY_COUNTDOWN_TICK_MS)
  if (resources.length === 0) {
    return null
  }

  return (
    <ul aria-label={t`Burned resources`} className="m-0 grid list-none gap-0.5 p-0 text-xs">
      {resources.map((resource) => (
        <li key={resource.resourceKey} className="text-slate-300">
          <Trans>
            {catalogResources.name(resource.resourceKey)}: burns{' '}
            {unitsPerHourFormat.format(burnRateUnitsPerHour(resource.rateMillionthsPerMs))} per
            hour, <DryState resource={resource} nowMs={nowMs} />
          </Trans>
        </li>
      ))}
    </ul>
  )
}

function DryState({ resource, nowMs }: { resource: BurnedResourceRow; nowMs: number }) {
  if (resource.dry) {
    return (
      <span className="text-amber-200">
        <Trans>dry</Trans>
      </span>
    )
  }
  if (resource.dryAt === null) {
    return (
      <span className="text-slate-100">
        <Trans>lasts longer than the game can count</Trans>
      </span>
    )
  }
  return (
    <span className="text-slate-100">
      <Trans>lasts {formatConstructionDuration((Date.parse(resource.dryAt) - nowMs) / 1000)}</Trans>
    </span>
  )
}
