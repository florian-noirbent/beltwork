import { useEffect, useState } from 'react'
import { useStation } from '../station/useStation'
import { fetchObjectives } from './api'

/**
 * Whether a factory of the station has a job of a blueprint that the first session asks to produce
 * (the metal plates). The objectives load once, and only when a factory has a job.
 */
export function useRunsObjectiveBlueprint(isEnabled: boolean): boolean {
  const { buildings, snapshotRefreshRevision } = useStation()
  const [objectiveBlueprintIds, setObjectiveBlueprintIds] = useState<readonly string[] | null>(null)
  const jobBlueprintIds = buildings.flatMap(({ factoryJob }) =>
    factoryJob === null ? [] : [factoryJob.blueprintId],
  )
  const needsObjectives = isEnabled && jobBlueprintIds.length > 0 && objectiveBlueprintIds === null

  useEffect(() => {
    if (!needsObjectives) {
      return
    }
    let isCancelled = false
    fetchObjectives().then(
      ({ objectives }) => {
        if (!isCancelled) {
          setObjectiveBlueprintIds(objectives.flatMap(({ blueprint_id: id }) => id ?? []))
        }
      },
      () => {
        // The next refresh of the station tries again.
      },
    )
    return () => {
      isCancelled = true
    }
  }, [needsObjectives, snapshotRefreshRevision])

  return isEnabled && jobBlueprintIds.some((id) => objectiveBlueprintIds?.includes(id))
}
