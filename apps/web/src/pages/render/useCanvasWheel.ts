import { useEffect, useRef, type RefObject } from 'react'

/**
 * Handles the wheel over a canvas and keeps the page from scrolling under it.
 *
 * React listens to `wheel` with a passive listener, whose `preventDefault()` does nothing and logs
 * an error, so an `onWheel` prop cannot stop the scroll of a page that is taller than the window.
 * This hook adds its own listener to the canvas, which is not passive.
 *
 * @param canvasRef The canvas.
 * @param isCanvasShown Whether the canvas is in the page: the canvas pages add it once they have
 * measured its container.
 * @param onWheel Called for each wheel event over the canvas. It may be a new function on every
 * render.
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
