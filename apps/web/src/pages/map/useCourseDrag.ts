import { useEffect, useEffectEvent, useRef, useState } from 'react'
import type { MapCoordinates } from '../../types/app'

/** `null` over the station itself, where a drop parks it. */
type DragTarget = { at: MapCoordinates | null }

/**
 * The drag of the player's station, which sets its course. Escape or a second finger cancels it, and
 * the page then ignores each of these pointers until it is lifted.
 */
export function useCourseDrag(onDrop: (target: MapCoordinates | null) => void) {
  const pointerIdRef = useRef<number | null>(null)
  const ignoredPointersRef = useRef(new Set<number>())
  /** The state shows it, and the drop reads the ref, which may be ahead of the last render. */
  const targetRef = useRef<DragTarget | null>(null)
  const [target, setTarget] = useState<DragTarget | null>(null)

  function aim(next: DragTarget | null) {
    targetRef.current = next
    setTarget(next)
  }

  function cancel() {
    if (pointerIdRef.current !== null) {
      ignoredPointersRef.current.add(pointerIdRef.current)
      pointerIdRef.current = null
      aim(null)
    }
  }

  const cancelOnEscape = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      cancel()
    }
  })
  const isDragging = target !== null
  useEffect(() => {
    if (!isDragging) {
      return
    }
    window.addEventListener('keydown', cancelOnEscape)
    return () => window.removeEventListener('keydown', cancelOnEscape)
  }, [isDragging])

  return {
    target,
    /** Whether the press belongs to a drag that it cancels, or that was cancelled before. */
    claimsPress(pointerId: number, isFirstFinger: boolean): boolean {
      if (pointerIdRef.current !== null && pointerIdRef.current !== pointerId) {
        cancel()
      }
      if (isFirstFinger) {
        // No other finger is down, so none is left to ignore.
        ignoredPointersRef.current.clear()
      } else if (ignoredPointersRef.current.size > 0) {
        ignoredPointersRef.current.add(pointerId)
      }
      return ignoredPointersRef.current.has(pointerId)
    },
    isIgnored: (pointerId: number) => ignoredPointersRef.current.has(pointerId),
    /** The pointer was lifted. Returns whether it was ignored until now. */
    release: (pointerId: number) => ignoredPointersRef.current.delete(pointerId),
    /** The pointer went down on the station. Nothing shows before it moves. */
    hold(pointerId: number) {
      pointerIdRef.current = pointerId
    },
    isHolding: () => pointerIdRef.current !== null,
    /** A drag that has not left the station yet has no target: it may be an unsteady tap. */
    moveTo(at: MapCoordinates | null) {
      if (at !== null || targetRef.current !== null) {
        aim({ at })
      }
    },
    /** Ends the drag. Returns whether there was one: it is a tap when the pointer never left the station. */
    drop(): boolean {
      const dropped = targetRef.current
      pointerIdRef.current = null
      aim(null)
      if (dropped !== null) {
        onDrop(dropped.at)
      }
      return dropped !== null
    },
    /** The browser took the pointer over. */
    abort() {
      cancel()
      ignoredPointersRef.current.clear()
    },
  }
}
