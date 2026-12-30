import { useLayoutEffect, useRef, type RefObject } from 'react'
import { prepareGhost } from '../features/effects/elementEffects'

type LeaveGhostOptions = {
  zIndex: number
  /** A constant function: it moves the copy away. */
  leave: (ghost: HTMLElement) => Animation
  /** What leaves when the element does, such as the panel around it. The element itself by default. */
  sourceOf?: (element: HTMLElement) => HTMLElement | null
}

/** Plays an exit for the element when React removes it. The options are read once. */
export function useLeaveGhost<T extends HTMLElement>(
  options: LeaveGhostOptions,
): RefObject<T | null> {
  const ref = useRef<T | null>(null)
  const optionsRef = useRef(options)

  useLayoutEffect(() => {
    const element = ref.current
    const { sourceOf, zIndex, leave } = optionsRef.current
    return () => {
      // The element is still in the page here, and leaves it later in the same commit.
      const source = element && (sourceOf ? sourceOf(element) : element)
      const show = source && prepareGhost(source, { zIndex, leave })
      if (show) {
        queueMicrotask(() => {
          // Strict mode runs this for an element that stays.
          if (!element?.isConnected) {
            show()
          }
        })
      }
    }
  }, [])

  return ref
}
