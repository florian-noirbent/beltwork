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
   * the player position is known). It is applied the first time it returns a view, and again
   * whenever the canvas size changes until the page sets a view with `setView`.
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

/**
 * Where the stored view comes from: `none` before the initial view could be computed, `initial`
 * while it is the page's initial view for `initialViewSize`, `page` once the page set a view (a
 * pan or a zoom).
 */
type CameraState =
  | { source: 'none'; view: CameraView }
  | { source: 'initial'; view: CameraView; initialViewSize: CanvasSize }
  | { source: 'page'; view: CameraView }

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
 * Measures the container, applies the initial view once it can be computed, applies it again when
 * the canvas size changes before the page sets a view, and keeps the offset clamped to the scene
 * when the canvas size or the scene changes. Those adjustments happen while rendering, not in an
 * effect, so the canvas is never drawn with an unclamped view
 * (https://react.dev/learn/you-might-not-need-an-effect#adjusting-some-state-when-a-prop-changes).
 * State is set during render only when the initial view is due for a new canvas size or the
 * clamped view differs from the stored one, so the re-render it triggers stores nothing and the
 * adjustment settles after one pass.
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
  const [camera, setCamera] = useState<CameraState>({ source: 'none', view: DEFAULT_VIEW })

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
    // Until the page sets a view, the initial view follows the canvas size: the layout around the
    // canvas can still change its size after the first measurement (the shell's credits and status
    // bar above it load after the page), and the first view must fit the canvas as it is shown.
    const initialView =
      camera.source === 'none' ||
      (camera.source === 'initial' && !isSameSize(camera.initialViewSize, canvasSize))
        ? getInitialView(canvasSize, scene)
        : null
    if (initialView) {
      currentCamera = {
        source: 'initial',
        view: clampView(initialView, canvasSize),
        initialViewSize: canvasSize,
      }
    } else if (camera.source !== 'none') {
      // The stored view was clamped when it was stored, so clamping it again only changes it when
      // the canvas size or the scene changed since. Comparing the result, not the inputs, keeps
      // this safe for a scene object that is recreated on every render.
      const clampedView = clampView(camera.view, canvasSize)
      if (!isSameView(clampedView, camera.view)) {
        currentCamera = { ...camera, view: clampedView }
      }
    }
  }

  if (currentCamera !== camera) {
    setCamera(currentCamera)
  }

  function setView(nextView: CameraView) {
    const storedView = canvasSize ? clampView(nextView, canvasSize) : nextView
    // A view set before the initial view could be computed is replaced by it once it can be.
    setCamera((current) =>
      current.source === 'none'
        ? { source: 'none', view: storedView }
        : { source: 'page', view: storedView },
    )
  }

  return {
    containerRef,
    canvasSize,
    view: currentCamera.view,
    setView,
  }
}
