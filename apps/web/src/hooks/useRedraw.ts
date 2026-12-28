import { useCallback, useState } from 'react'

/**
 * For a canvas drawn in an effect: `revision` goes in the effect's dependencies and `redraw`, which
 * is stable, to what loads its images.
 */
export function useRedraw(): { revision: number; redraw: () => void } {
  const [revision, setRevision] = useState(0)
  const redraw = useCallback(() => setRevision((current) => current + 1), [])
  return { revision, redraw }
}
