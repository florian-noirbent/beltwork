import { burnRateUnitsPerHour } from '../../../../components/station/stationStatusModel'
import { useCatalog } from '../../../../features/catalog/useCatalog'
import { useNowMs } from '../../../../hooks/useNowMs'
import type { BurnedResourceRow } from '../../../../types/app'
import { formatConstructionDuration } from '../construction/constructionOrder'

/** How often the time left until a resource runs dry is refreshed. */
const DRY_COUNTDOWN_TICK_MS = 1_000

const unitsPerHourFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 })

type BurnedResourceListProps = {
  /** The resources the station burns, from the status of the snapshot. */
  resources: BurnedResourceRow[]
}

/**
 * What the station burns continuously (ADR-0007, section 6): each resource with its rate per hour,
 * and whether it is dry or how long it lasts at that rate. It renders nothing when nothing burns.
 */
export function BurnedResourceList({ resources }: BurnedResourceListProps) {
  const { resources: catalogResources } = useCatalog()
  const nowMs = useNowMs(resources.length > 0, DRY_COUNTDOWN_TICK_MS)
  if (resources.length === 0) {
    return null
  }

  return (
    <ul aria-label="Burned resources" className="m-0 grid list-none gap-0.5 p-0 text-xs">
      {resources.map((resource) => (
        <li key={resource.resourceKey} className="text-slate-300">
          {catalogResources.name(resource.resourceKey)}: burns{' '}
          {unitsPerHourFormat.format(burnRateUnitsPerHour(resource.rateMillionthsPerMs))} per hour,{' '}
          <DryState resource={resource} nowMs={nowMs} />
        </li>
      ))}
    </ul>
  )
}

/** Whether a burned resource is dry, or how long it lasts at its rate. */
function DryState({ resource, nowMs }: { resource: BurnedResourceRow; nowMs: number }) {
  if (resource.dry) {
    return <span className="text-amber-200">dry</span>
  }
  if (resource.dryAt === null) {
    return <span className="text-slate-100">lasts longer than the game can count</span>
  }
  return (
    <span className="text-slate-100">
      lasts {formatConstructionDuration((Date.parse(resource.dryAt) - nowMs) / 1000)}
    </span>
  )
}
