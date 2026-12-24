import { useEffect, useMemo, useRef, useState } from 'react'
import { useStation } from '../station/useStation'
import { fetchObjectives } from './api'
import { summarizeObjectives, type ObjectivesSummary } from './objectivesModel'

/**
 * Loads after every refresh of the station snapshots. `GET /v1/objectives` settles no station, so
 * the first load waits for the first snapshot, whose settle writes the journal entry that completes
 * an objective. A failed load keeps the last list.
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
