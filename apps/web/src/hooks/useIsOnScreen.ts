import { type RefObject, useEffect, useState } from 'react'

/** Starts an animation again a little before its element scrolls into view. */
const ROOT_MARGIN = '200px'

/**
 * Whether the element is in or near the viewport, so a canvas far from it need not animate. `true`
 * where the browser cannot tell.
 */
export function useIsOnScreen(ref: RefObject<Element | null>): boolean {
  const [isOnScreen, setIsOnScreen] = useState(true)

  useEffect(() => {
    const element = ref.current
    if (!element || typeof IntersectionObserver === 'undefined') {
      return
    }
    const observer = new IntersectionObserver(
      (entries) => setIsOnScreen(entries[entries.length - 1].isIntersecting),
      { rootMargin: ROOT_MARGIN },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref])

  return isOnScreen
}
