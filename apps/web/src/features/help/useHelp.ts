import { useCallback, useEffect, useRef, useState } from 'react'
import { useStation } from '../station/useStation'
import { fetchHelp, type HelpState } from './api'

/** When this clock is ahead of the API's, nothing has changed there yet. */
const RETRY_MS = 30_000

export type Help = {
  /** `null` until the first load. Kept while a later one fails. */
  state: HelpState | null
  hasFailed: boolean
  /** What the API answered to an order of the player. */
  apply: (state: HelpState) => void
  reload: () => void
}

/**
 * Loaded again with the station, which happens when a crate is sent to the player and when it
 * arrives, when the player's request expires, and when they may ask for the next crate.
 */
export function useHelp(): Help {
  const { playerStation, snapshotRefreshRevision } = useStation()
  const hasStation = playerStation !== null
  const [state, setState] = useState<HelpState | null>(null)
  const [hasFailed, setHasFailed] = useState(false)
  const [reloadRevision, setReloadRevision] = useState(0)
  /** Counts the loads and the orders, so that an older answer is dropped. */
  const sequenceRef = useRef(0)

  const apply = useCallback((next: HelpState) => {
    sequenceRef.current += 1
    setState(next)
    setHasFailed(false)
  }, [])
  const reload = useCallback(() => setReloadRevision((revision) => revision + 1), [])

  useEffect(() => {
    if (!hasStation) {
      return
    }
    const sequence = ++sequenceRef.current
    fetchHelp().then(
      (next) => {
        if (sequence === sequenceRef.current) {
          apply(next)
        }
      },
      () => {
        if (sequence === sequenceRef.current) {
          setHasFailed(true)
        }
      },
    )
    return () => {
      sequenceRef.current += 1
    }
  }, [apply, hasStation, reloadRevision, snapshotRefreshRevision])

  useEffect(() => {
    const changesAtMs = state?.request?.expiresAtMs ?? state?.nextRequestAtMs ?? null
    if (changesAtMs === null) {
      return
    }
    const waitMs = Math.max(RETRY_MS, changesAtMs - Date.now())
    const timer = setTimeout(reload, waitMs)
    return () => clearTimeout(timer)
    // Each reload sets the timer again, also one that fails.
  }, [reload, reloadRevision, state])

  return { state, hasFailed, apply, reload }
}
