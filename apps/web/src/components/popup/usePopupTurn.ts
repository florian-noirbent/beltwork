import { useContext, useEffect, useId } from 'react'
import { PopupQueueContext } from './popupQueueContext'

/** Queues the popup for as long as it is mounted. `true` while it may show. */
export function usePopupTurn(): boolean {
  const context = useContext(PopupQueueContext)
  if (context === null) {
    throw new Error('usePopupTurn must be used within PopupQueueProvider')
  }
  const { current, join } = context
  const id = useId()
  useEffect(() => join(id), [id, join])
  return current === id
}
