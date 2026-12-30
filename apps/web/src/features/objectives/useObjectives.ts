import type { ObjectivesResponse } from '@beltwork/contracts'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { useStation } from '../station/useStation'
import { fetchObjectives } from './api'

/**
 * Loads after every refresh of the station snapshots. `GET /v1/objectives` settles no station, so
 * the first load waits for the first snapshot, whose settle writes the journal entry that completes
 * an objective. A failed load keeps the last list. `onLoad` hears each answer that counts.
 */
export function useObjectives(
  onLoad?: (response: ObjectivesResponse) => void,
): ObjectivesResponse | null {
  const { snapshotRefreshRevision, playerStation, inventoryError } = useStation()
  const [response, setResponse] = useState<ObjectivesResponse | null>(null)
  const requestRef = useRef(0)
  const handleLoad = useEffectEvent((loaded: ObjectivesResponse) => {
    setResponse(loaded)
    onLoad?.(loaded)
  })
  const hasFirstSnapshotEnded = playerStation !== null || inventoryError !== null

  useEffect(() => {
    if (!hasFirstSnapshotEnded) {
      return
    }
    requestRef.current += 1
    const request = requestRef.current
    fetchObjectives().then(
      (loaded) => {
        if (request === requestRef.current) {
          handleLoad(loaded)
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

  return response
}
