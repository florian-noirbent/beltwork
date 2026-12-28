import { createContext } from 'react'

export type PopupQueueContextValue = {
  /** The id of the popup on screen, or `null`. */
  current: string | null
  /** Puts a popup at the end of the queue, and returns the function that takes it out. */
  join: (id: string) => () => void
}

export const PopupQueueContext = createContext<PopupQueueContextValue | null>(null)
