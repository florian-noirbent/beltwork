import { useState } from 'react'

export type StartNow = {
  start: () => void
  isStarting: boolean
  hasFailed: boolean
}

/** Shared by the page's buttons, so a second press never creates a second guest. */
export function useStartNow(onStartNow: () => Promise<void>): StartNow {
  const [status, setStatus] = useState<'idle' | 'starting' | 'failed'>('idle')

  async function start() {
    if (status === 'starting') {
      return
    }
    setStatus('starting')
    try {
      await onStartNow()
      setStatus('idle')
    } catch {
      setStatus('failed')
    }
  }

  return {
    start: () => void start(),
    isStarting: status === 'starting',
    hasFailed: status === 'failed',
  }
}
