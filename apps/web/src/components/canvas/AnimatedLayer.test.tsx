import { render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AnimatedLayer } from './AnimatedLayer'

const camera = { scale: 1, offsetX: 0, offsetY: 0 }

let frames: FrameRequestCallback[]

function runFrame(now: number) {
  const due = frames
  frames = []
  due.forEach((callback) => callback(now))
}

beforeEach(() => {
  frames = []
  vi.spyOn(performance, 'now').mockReturnValue(1000)
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => frames.push(callback))
  vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementation(
    () =>
      ({
        setTransform: vi.fn(),
        clearRect: vi.fn(),
        createRadialGradient: vi.fn(),
      }) as unknown as CanvasRenderingContext2D,
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('AnimatedLayer', () => {
  it('draws in the same frame as a camera move, and at its frame rate while the camera is still', () => {
    const drawn = vi.fn()
    const layer = (offsetX: number) => (
      <AnimatedLayer
        width={100}
        height={100}
        camera={{ ...camera, offsetX }}
        draw={(_context, timeMs) => drawn(offsetX, timeMs)}
      />
    )
    const { rerender } = render(layer(0))
    runFrame(1000)
    drawn.mockClear()

    vi.mocked(performance.now).mockReturnValue(1010)
    rerender(layer(5))
    expect(drawn.mock.calls).toEqual([[5, 10]])

    rerender(layer(5))
    runFrame(1020)
    expect(drawn).toHaveBeenCalledTimes(1)

    runFrame(1050)
    expect(drawn.mock.calls).toEqual([
      [5, 10],
      [5, 50],
    ])
  })

  it('follows the camera at once under reduced motion, with its clock at 0', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    const drawn = vi.fn()
    const layer = (scale: number) => (
      <AnimatedLayer
        width={100}
        height={100}
        camera={{ ...camera, scale }}
        draw={(_context, timeMs) => drawn(scale, timeMs)}
      />
    )
    const { rerender } = render(layer(1))
    runFrame(1000)
    drawn.mockClear()

    vi.mocked(performance.now).mockReturnValue(1010)
    rerender(layer(2))
    expect(drawn.mock.calls).toEqual([[2, 0]])
  })

  it('draws at once when its size changes under a camera that stays', () => {
    const drawn = vi.fn()
    const layer = (width: number) => (
      <AnimatedLayer width={width} height={100} camera={camera} draw={() => drawn(width)} />
    )
    const { rerender } = render(layer(100))
    runFrame(1000)
    drawn.mockClear()

    rerender(layer(200))
    expect(drawn.mock.calls).toEqual([[200]])
  })
})
