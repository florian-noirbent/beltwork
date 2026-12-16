import { useEffect, useMemo, useRef, useState } from 'react'
import { useStation } from '../station/useStation'
import { fetchObjectives } from './api'
import { summarizeObjectives, type ObjectivesSummary } from './objectivesModel'

/**
 * Loads the objectives of the guided first session once the station's first snapshot is in (or
 * has failed), and again after every refresh of the station snapshots
 * (`snapshotRefreshRevision`): a station action, a due-event refresh or the shell's refresh
 * button. `GET /v1/objectives` settles no station: the journal entry that completes an objective
 * is written by the settle that a station snapshot runs. So the first load waits for the first
 * snapshot instead of racing it, and the list follows the station without polling.
 *
 * A failed load keeps the last list, and a response that arrives after a newer request started,
 * or after the shell unmounted, is dropped.
 *
 * @returns The summary of the objectives, or `null` until the first load succeeds.
 */
export function useObjectives(): ObjectivesSummary | null {
  const { snapshotRefreshRevision, playerStation, inventoryError } = useStation()
  const [objectives, setObjectives] = useState<ObjectivesSummary['objectives'] | null>(null)
  const requestRef = useRef(0)
  const hasFirstSnapshotEnded = playerStation !== null || inventoryError !== null

  useEffect(() => {
    if (!hasFirstSnapshotEnded) {
      return
    }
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
  }, [hasFirstSnapshotEnded, snapshotRefreshRevision])

  return useMemo(() => (objectives === null ? null : summarizeObjectives(objectives)), [objectives])
}
