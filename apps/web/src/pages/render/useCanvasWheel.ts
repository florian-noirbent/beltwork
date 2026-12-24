import { useEffect, useRef, type RefObject } from 'react'

/**
 * Keeps the page from scrolling under the canvas. React listens to `wheel` with a passive listener,
 * whose `preventDefault` does nothing, so this hook adds its own listener, which is not passive.
 */
export function useCanvasWheel(
  canvasRef: RefObject<HTMLCanvasElement | null>,
  isCanvasShown: boolean,
  onWheel: (event: WheelEvent) => void,
) {
  const onWheelRef = useRef(onWheel)
  useEffect(() => {
    onWheelRef.current = onWheel
  }, [onWheel])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!isCanvasShown || canvas === null) {
      return
    }
    function handleWheel(event: WheelEvent) {
      event.preventDefault()
      onWheelRef.current(event)
    }
    canvas.addEventListener('wheel', handleWheel, { passive: false })
    return () => {
      canvas.removeEventListener('wheel', handleWheel)
    }
  }, [canvasRef, isCanvasShown])
}
