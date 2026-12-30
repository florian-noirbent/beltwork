import { useContext, useEffect, useState } from 'react'
import type { JournalEventRow } from '../../types/app'
import { AuthSessionContext } from '../auth/authSessionContext'

const keyOf = (playerId: string) => `beltwork.seen-journal.${playerId}`

function readSeenAtMs(playerId: string): number | null {
  try {
    const stored = Number(localStorage.getItem(keyOf(playerId)))
    return stored > 0 ? stored : null
  } catch {
    return null
  }
}

function saveSeenAtMs(playerId: string, seenAtMs: number): void {
  try {
    localStorage.setItem(keyOf(playerId), String(seenAtMs))
  } catch {
    // Then no entry is marked as new at the next visit.
  }
}

/** How long an entry stays new once the list shows, which is as long as its light takes. */
const NEW_FOR_MS = 2_000

/**
 * Tells which entries are newer than all that this browser showed before. At the first visit none is,
 * and once lit they are no longer new, so a filter does not light them again.
 */
export function useSeenJournal(events: readonly JournalEventRow[]) {
  const playerId = useContext(AuthSessionContext)?.profile.id ?? ''
  const [seenAtMs, setSeenAtMs] = useState(() => readSeenAtMs(playerId))
  const newestAtMs = Math.max(0, ...events.map(({ occurredAt }) => Date.parse(occurredAt) || 0))

  useEffect(() => {
    if (newestAtMs === 0) {
      return
    }
    const timer = setTimeout(
      () => setSeenAtMs((seen) => Math.max(seen ?? 0, newestAtMs)),
      NEW_FOR_MS,
    )
    return () => clearTimeout(timer)
  }, [newestAtMs])

  useEffect(() => {
    if (newestAtMs > (readSeenAtMs(playerId) ?? 0)) {
      saveSeenAtMs(playerId, newestAtMs)
    }
  }, [playerId, newestAtMs])

  return ({ occurredAt }: JournalEventRow) => seenAtMs !== null && Date.parse(occurredAt) > seenAtMs
}
