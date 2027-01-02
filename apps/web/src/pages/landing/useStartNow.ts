import { t } from '@lingui/core/macro'
import { useState } from 'react'
import { requestErrorMessage } from '../../api/requestErrorMessage'

export type StartNow = {
  start: () => void
  isStarting: boolean
  /** Why no guest could be created, or `null`. */
  error: string | null
}

/** Shared by the page's buttons, so a second press never creates a second guest. */
export function useStartNow(onStartNow: () => Promise<void>): StartNow {
  const [isStarting, setIsStarting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function start() {
    if (isStarting) {
      return
    }
    setIsStarting(true)
    setError(null)
    try {
      await onStartNow()
    } catch (startError) {
      setError(
        requestErrorMessage(
          startError,
          t`Your station could not be created. Check your connection and try again.`,
        ),
      )
    } finally {
      setIsStarting(false)
    }
  }

  return { start: () => void start(), isStarting, error }
}
