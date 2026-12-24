import { vi } from 'vitest'

type ViewportSize = {
  width: number
  height: number
}

/**
 * Gives every element a bounding box of the given size at the page origin, and replaces
 * `ResizeObserver` with one the test can trigger. The shared teardown removes both.
 */
export function stubCanvasViewport(initialSize: ViewportSize) {
  let size = initialSize
  const activeCallbacks = new Set<() => void>()

  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () =>
      ({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        width: size.width,
        height: size.height,
        right: size.width,
        bottom: size.height,
        toJSON: () => ({}),
      }) as DOMRect,
  )

  class ControlledResizeObserver {
    private readonly notify: () => void

    constructor(callback: ResizeObserverCallback) {
      this.notify = () => callback([], this)
    }

    observe() {
      activeCallbacks.add(this.notify)
    }

    unobserve() {
      activeCallbacks.delete(this.notify)
    }

    disconnect() {
      activeCallbacks.delete(this.notify)
    }
  }

  vi.stubGlobal('ResizeObserver', ControlledResizeObserver)

  return {
    resize(nextSize: ViewportSize) {
      size = nextSize
      for (const notify of activeCallbacks) {
        notify()
      }
    },
  }
}
