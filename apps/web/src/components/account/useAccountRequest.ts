import { useCallback, useRef, useState } from 'react'
import { accountErrorMessage } from '../../features/auth/accountErrorMessage'

/** Runs one change of the account at a time, and keeps the reason when it fails. */
export function useAccountRequest() {
  const isRunningRef = useRef(false)
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  /** Resolves to whether the change was saved. */
  const run = useCallback(async (request: () => Promise<unknown>): Promise<boolean> => {
    if (isRunningRef.current) {
      return false
    }
    isRunningRef.current = true
    setIsSaving(true)
    setError(null)
    try {
      await request()
      return true
    } catch (requestError) {
      setError(accountErrorMessage(requestError))
      return false
    } finally {
      isRunningRef.current = false
      setIsSaving(false)
    }
  }, [])

  return { run, isSaving, error, setError }
}
