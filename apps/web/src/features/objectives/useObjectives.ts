import { useEffect, useMemo, useRef, useState } from 'react'
import { useStation } from '../station/useStation'
import { fetchObjectives } from './api'
import { summarizeObjectives, type ObjectivesSummary } from './objectivesModel'

/**
 * Loads the objectives of the guided first session when the shell mounts, and again after every
 * refresh of the station snapshots (`snapshotRefreshRevision`): a station action, a due-event
 * refresh or the shell's refresh button. The journal entry that completes an objective is written
 * by the settle that such a refresh runs, so the list follows the station without polling.
 *
 * A failed load keeps the last list, and a response that arrives after a newer request started,
 * or after the shell unmounted, is dropped.
 *
 * @returns The summary of the objectives, or `null` until the first load succeeds.
 */
export function useObjectives(): ObjectivesSummary | null {
  const { snapshotRefreshRevision } = useStation()
  const [objectives, setObjectives] = useState<ObjectivesSummary['objectives'] | null>(null)
  const requestRef = useRef(0)

  useEffect(() => {
    requestRef.current += 1
    const request = requestRef.current
    fetchObjectives().then(
      (response) => {
        if (request === requestRef.current) {
          setObjectives(response.objectives)
        }
      },
      () => {
        // The last list stays; the next refresh of the station tries again.
      },
    )
    return () => {
      requestRef.current += 1
    }
  }, [snapshotRefreshRevision])

  return useMemo(() => (objectives === null ? null : summarizeObjectives(objectives)), [objectives])
}
