import { useEffect, useEffectEvent, useRef, useState } from 'react'
import type { MapCoordinates } from '../../types/app'

/** `null` over the station itself, where a drop parks it. */
type DragTarget = { at: MapCoordinates | null }

/**
 * The drag of the player's station, which sets its course. Escape or a second finger cancels it, and
 * the page then ignores that pointer until it goes down again.
 */
export function useCourseDrag(onDrop: (target: MapCoordinates | null) => void) {
  const pointerIdRef = useRef<number | null>(null)
  const isCancelledRef = useRef(false)
  const [target, setTarget] = useState<DragTarget | null>(null)

  function stop() {
    pointerIdRef.current = null
    setTarget(null)
  }

  function cancel() {
    if (pointerIdRef.current !== null) {
      isCancelledRef.current = true
      stop()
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
    cancel,
    /** Whether this press belongs to a drag that is on or was cancelled. A second finger cancels it. */
    claimsPress(pointerId: number, isFirstFinger: boolean): boolean {
      if (pointerIdRef.current !== null && pointerIdRef.current !== pointerId) {
        cancel()
      }
      if (isFirstFinger) {
        isCancelledRef.current = false
      }
      return isCancelledRef.current
    },
    isCancelled: () => isCancelledRef.current,
    /** The pointer went down on the station. Nothing shows before it moves. */
    hold(pointerId: number) {
      pointerIdRef.current = pointerId
    },
    isHolding: () => pointerIdRef.current !== null,
    moveTo(at: MapCoordinates | null) {
      setTarget({ at })
    },
    /** Ends the drag. Nothing happens when the pointer never moved. */
    drop() {
      stop()
      if (target !== null) {
        onDrop(target.at)
      }
    },
  }
}
