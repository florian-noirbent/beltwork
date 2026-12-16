import { act, render } from '@testing-library/react'
import { useEffect } from 'react'
import { describe, expect, it } from 'vitest'
import { stubCanvasViewport } from '../../test/fixtures/canvasViewport'
import {
  useCanvasCamera,
  type CameraOffset,
  type CameraView,
  type CanvasCameraOptions,
} from './useCanvasCamera'

type Scene = { maxX: number }

// Keeps x within [-scene.maxX * scale + width, 0] and y at 0, which is enough to observe clamping.
function clampToScene(
  offset: CameraOffset,
  scale: number,
  canvasSize: { width: number },
  scene: Scene,
): CameraOffset {
  const minX = Math.min(0, canvasSize.width - scene.maxX * scale)
  return { x: Math.min(0, Math.max(minX, offset.x)), y: 0 }
}

type CameraHandle = Omit<ReturnType<typeof useCanvasCamera<Scene>>, 'containerRef'>

function renderCamera(options: CanvasCameraOptions<Scene>) {
  const latest: { current: CameraHandle | null } = { current: null }

  function Harness(props: CanvasCameraOptions<Scene>) {
    const { containerRef, ...camera } = useCanvasCamera(props)
    // Publish every committed camera to the test.
    useEffect(() => {
      latest.current = camera
    })
    return <div ref={containerRef} />
  }

  const view = render(<Harness {...options} />)

  return {
    get camera(): CameraHandle {
      if (!latest.current) {
        throw new Error('camera_not_rendered')
      }
      return latest.current
    },
    rerender(nextOptions: CanvasCameraOptions<Scene>) {
      view.rerender(<Harness {...nextOptions} />)
    },
  }
}

const wideScene: Scene = { maxX: 2000 }
const startAtMinus300: CameraView = { scale: 1, offset: { x: -300, y: 0 } }

describe('useCanvasCamera', () => {
  it('measures the container and applies the initial view, clamped', () => {
    stubCanvasViewport({ width: 800.6, height: 600 })

    const harness = renderCamera({
      scene: wideScene,
      getInitialView: () => ({ scale: 1, offset: { x: -5000, y: 40 } }),
      clampOffset: clampToScene,
    })

    expect(harness.camera.canvasSize).toEqual({ width: 800, height: 600 })
    expect(harness.camera.view).toEqual({ scale: 1, offset: { x: -1200, y: 0 } })
  })

  it('keeps the default view until the initial view can be computed, then applies it once', () => {
    stubCanvasViewport({ width: 800, height: 600 })
    const options = { scene: wideScene, clampOffset: clampToScene }

    const harness = renderCamera({ ...options, getInitialView: () => null })
    expect(harness.camera.view).toEqual({ scale: 1, offset: { x: 0, y: 0 } })

    harness.rerender({ ...options, getInitialView: () => startAtMinus300 })
    expect(harness.camera.view).toEqual(startAtMinus300)

    harness.rerender({ ...options, getInitialView: () => ({ scale: 2, offset: { x: 0, y: 0 } }) })
    expect(harness.camera.view).toEqual(startAtMinus300)
  })

  it('replaces a view set before the initial view is applied', () => {
    stubCanvasViewport({ width: 800, height: 600 })
    const options = { scene: wideScene, clampOffset: clampToScene }
    const harness = renderCamera({ ...options, getInitialView: () => null })

    act(() => {
      harness.camera.setView({ scale: 1, offset: { x: -5000, y: 0 } })
    })
    expect(harness.camera.view).toEqual({ scale: 1, offset: { x: -1200, y: 0 } })

    harness.rerender({ ...options, getInitialView: () => startAtMinus300 })
    expect(harness.camera.view).toEqual(startAtMinus300)
  })

  it('clamps views set by the page', () => {
    stubCanvasViewport({ width: 800, height: 600 })
    const harness = renderCamera({
      scene: wideScene,
      getInitialView: () => startAtMinus300,
      clampOffset: clampToScene,
    })

    act(() => {
      harness.camera.setView({ scale: 0.5, offset: { x: -900, y: 10 } })
    })

    expect(harness.camera.view).toEqual({ scale: 0.5, offset: { x: -200, y: 0 } })
  })

  it('applies the initial view again when the canvas is resized before the page sets a view', () => {
    const viewport = stubCanvasViewport({ width: 800, height: 600 })
    // Centres x = 1000 of the scene, as the map centres the player's station.
    const harness = renderCamera({
      scene: wideScene,
      getInitialView: (canvasSize) => ({
        scale: 1,
        offset: { x: canvasSize.width / 2 - 1000, y: 0 },
      }),
      clampOffset: clampToScene,
    })
    expect(harness.camera.view).toEqual({ scale: 1, offset: { x: -600, y: 0 } })

    // The layout above the canvas settles, for example once the shell's status bar has loaded.
    act(() => {
      viewport.resize({ width: 600, height: 500 })
    })
    expect(harness.camera.canvasSize).toEqual({ width: 600, height: 500 })
    expect(harness.camera.view).toEqual({ scale: 1, offset: { x: -700, y: 0 } })
  })

  it('keeps the view the page set when the canvas is resized, clamping its offset', () => {
    const viewport = stubCanvasViewport({ width: 800, height: 600 })
    const harness = renderCamera({
      scene: wideScene,
      getInitialView: (canvasSize) => ({
        scale: 1,
        offset: { x: canvasSize.width / 2 - 1000, y: 0 },
      }),
      clampOffset: clampToScene,
    })

    act(() => {
      harness.camera.setView({ scale: 1, offset: { x: -1200, y: 0 } })
    })
    act(() => {
      viewport.resize({ width: 1500, height: 600 })
    })
    expect(harness.camera.view).toEqual({ scale: 1, offset: { x: -500, y: 0 } })

    // The clamped offset is kept: growing back does not restore the earlier position.
    act(() => {
      viewport.resize({ width: 800, height: 600 })
    })
    expect(harness.camera.view).toEqual({ scale: 1, offset: { x: -500, y: 0 } })
  })

  it('clamps the stored offset again when the scene changes', () => {
    stubCanvasViewport({ width: 800, height: 600 })
    const options = {
      getInitialView: () => ({ scale: 1, offset: { x: -1200, y: 0 } }),
      clampOffset: clampToScene,
    }
    const harness = renderCamera({ ...options, scene: wideScene })

    harness.rerender({ ...options, scene: { maxX: 1000 } })

    expect(harness.camera.view).toEqual({ scale: 1, offset: { x: -200, y: 0 } })
  })

  it('accepts a scene object that is recreated on every render', () => {
    const viewport = stubCanvasViewport({ width: 800, height: 600 })

    // Comparing the scene by reference would set state on every render: React would throw
    // "Too many re-renders" while mounting.
    function InlineSceneHarness() {
      const { containerRef, view } = useCanvasCamera({
        scene: { maxX: 2000 },
        getInitialView: () => ({ scale: 1, offset: { x: -1200, y: 0 } }),
        clampOffset: clampToScene,
      })
      return <div ref={containerRef} data-testid="camera" data-offset-x={view.offset.x} />
    }

    const { getByTestId } = render(<InlineSceneHarness />)
    expect(getByTestId('camera')).toHaveAttribute('data-offset-x', '-1200')

    act(() => {
      viewport.resize({ width: 1500, height: 600 })
    })
    expect(getByTestId('camera')).toHaveAttribute('data-offset-x', '-500')
  })

  it('does not commit an update when the container reports an unchanged size', () => {
    const viewport = stubCanvasViewport({ width: 800, height: 600 })
    let commitCount = 0

    function CountingHarness() {
      const { containerRef } = useCanvasCamera({
        scene: wideScene,
        getInitialView: () => startAtMinus300,
        clampOffset: clampToScene,
      })
      useEffect(() => {
        commitCount += 1
      })
      return <div ref={containerRef} />
    }

    render(<CountingHarness />)
    const commitsAfterMount = commitCount

    act(() => {
      viewport.resize({ width: 800, height: 600 })
    })
    expect(commitCount).toBe(commitsAfterMount)
  })
})
