import { useSyncExternalStore } from 'react'

/** Whether the API refused this app as too old. Only a new version, and so a new start, ends it. */
let isOutdated = false
const listeners = new Set<() => void>()

export function markAppOutdated(): void {
  isOutdated = true
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useIsAppOutdated(): boolean {
  return useSyncExternalStore(subscribe, () => isOutdated)
}
