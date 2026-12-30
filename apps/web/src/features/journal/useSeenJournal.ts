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

/**
 * Tells which entries are newer than all that this browser showed before this visit of the journal.
 * At the first visit none is.
 */
export function useSeenJournal(events: readonly JournalEventRow[]) {
  const playerId = useContext(AuthSessionContext)?.profile.id ?? ''
  const [seenAtMs] = useState(() => readSeenAtMs(playerId))
  const newestAtMs = Math.max(0, ...events.map(({ occurredAt }) => Date.parse(occurredAt) || 0))

  useEffect(() => {
    if (newestAtMs > (readSeenAtMs(playerId) ?? 0)) {
      saveSeenAtMs(playerId, newestAtMs)
    }
  }, [playerId, newestAtMs])

  return ({ occurredAt }: JournalEventRow) => seenAtMs !== null && Date.parse(occurredAt) > seenAtMs
}
