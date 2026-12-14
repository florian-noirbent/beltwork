import { useEffect, useRef, useState } from 'react'

export type CanvasSize = {
  width: number
  height: number
}

export type CameraOffset = {
  x: number
  y: number
}

export type CameraView = {
  scale: number
  offset: CameraOffset
}

export type CanvasCameraOptions<TScene> = {
  /**
   * What the camera is clamped to, such as the map world bounds or the station image size. It is
   * only passed to `getInitialView` and `clampOffset`, so it may be a new object on every render.
   */
  scene: TScene
  /**
   * Returns the view to start from, or `null` while it cannot be computed yet (for example before
   * the player position is known). It is applied once, the first time it returns a view.
   */
  getInitialView: (canvasSize: CanvasSize, scene: TScene) => CameraView | null
  /**
   * Keeps an offset inside the scene for the given scale and canvas size. It must be pure and
   * idempotent (clamping a clamped offset returns it unchanged), because the hook clamps the stored
   * view on every render and stores the result only when it differs.
   */
  clampOffset: (
    offset: CameraOffset,
    scale: number,
    canvasSize: CanvasSize,
    scene: TScene,
  ) => CameraOffset
}

type CameraState = {
  view: CameraView
  /** Whether the initial view was applied. Until then the view is never clamped automatically. */
  hasInitialView: boolean
}

const DEFAULT_VIEW: CameraView = { scale: 1, offset: { x: 0, y: 0 } }

function isSameView(a: CameraView, b: CameraView): boolean {
  return a.scale === b.scale && a.offset.x === b.offset.x && a.offset.y === b.offset.y
}

function isSameSize(a: CanvasSize, b: CanvasSize): boolean {
  return a.width === b.width && a.height === b.height
}

/**
 * Pan and zoom state for a canvas that fills its container.
 *
 * Measures the container, applies the initial view once it can be computed, and keeps the offset
 * clamped to the scene when the canvas size or the scene changes. Those adjustments happen while
 * rendering, not in an effect, so the canvas is never drawn with an unclamped view
 * (https://react.dev/learn/you-might-not-need-an-effect#adjusting-some-state-when-a-prop-changes).
 * State is set during render only when the adjusted view differs from the stored one, so the
 * re-render it triggers stores nothing and the adjustment settles after one pass.
 *
 * @param options Scene, initial view and clamping rule of the page.
 * @returns Container ref to attach, measured canvas size, current view, and `setView`, which
 * clamps the requested view before storing it.
 */
export function useCanvasCamera<TScene>({
  scene,
  getInitialView,
  clampOffset,
}: CanvasCameraOptions<TScene>) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [canvasSize, setCanvasSize] = useState<CanvasSize | null>(null)
  const [camera, setCamera] = useState<CameraState>({
    view: DEFAULT_VIEW,
    hasInitialView: false,
  })

  useEffect(() => {
    const element = containerRef.current
    if (!element) {
      return
    }

    const measure = () => {
      const rect = element.getBoundingClientRect()
      const measured = {
        width: Math.max(1, Math.floor(rect.width)),
        height: Math.max(1, Math.floor(rect.height)),
      }
      // Keep the stored object when the size is unchanged, so an observer callback that reports
      // the same size does not re-render the page.
      setCanvasSize((previous) =>
        previous && isSameSize(previous, measured) ? previous : measured,
      )
    }

    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => {
      observer.disconnect()
    }
  }, [])

  function clampView(view: CameraView, size: CanvasSize): CameraView {
    return { scale: view.scale, offset: clampOffset(view.offset, view.scale, size, scene) }
  }

  let currentCamera = camera
  if (canvasSize) {
    if (!camera.hasInitialView) {
      const initialView = getInitialView(canvasSize, scene)
      if (initialView) {
        currentCamera = { view: clampView(initialView, canvasSize), hasInitialView: true }
      }
    } else {
      // The stored view was clamped when it was stored, so clamping it again only changes it when
      // the canvas size or the scene changed since. Comparing the result, not the inputs, keeps
      // this safe for a scene object that is recreated on every render.
      const clampedView = clampView(camera.view, canvasSize)
      if (!isSameView(clampedView, camera.view)) {
        currentCamera = { view: clampedView, hasInitialView: true }
      }
    }
  }

  if (currentCamera !== camera) {
    setCamera(currentCamera)
  }

  function setView(nextView: CameraView) {
    const storedView = canvasSize ? clampView(nextView, canvasSize) : nextView
    setCamera((current) => ({ ...current, view: storedView }))
  }

  return {
    containerRef,
    canvasSize,
    view: currentCamera.view,
    setView,
  }
}
