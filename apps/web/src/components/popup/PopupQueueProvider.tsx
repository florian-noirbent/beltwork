import { type ReactNode, useCallback, useMemo, useState } from 'react'
import { PopupQueueContext, type PopupQueueContextValue } from './popupQueueContext'

/** Shows the popups of the shell one at a time, in the order they came. */
export function PopupQueueProvider({ children }: { children: ReactNode }) {
  const [queue, setQueue] = useState<readonly string[]>([])

  const join = useCallback((id: string) => {
    setQueue((current) => [...current, id])
    return () => setQueue((current) => current.filter((waiting) => waiting !== id))
  }, [])

  const value = useMemo<PopupQueueContextValue>(
    () => ({ current: queue[0] ?? null, join }),
    [queue, join],
  )

  return <PopupQueueContext.Provider value={value}>{children}</PopupQueueContext.Provider>
}
