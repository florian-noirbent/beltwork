/**
 * Shared Vitest setup for web tests.
 *
 * Registers DOM-specific matchers and enforces per-test isolation: every test starts with fresh
 * browser stubs, and everything a test installs (spies, fake timers, stubbed globals, mounted
 * React trees) is torn down after it, so no state leaks into the next test or file.
 */
import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, beforeEach, vi } from 'vitest'

class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}

/**
 * Builds a no-op 2D context, because jsdom does not implement canvas rendering.
 *
 * @returns Canvas context whose drawing methods are spies.
 */
function createCanvasContextStub(): CanvasRenderingContext2D {
  const context = {
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    drawImage: vi.fn(),
    beginPath: vi.fn(),
    roundRect: vi.fn(),
    arc: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillText: vi.fn(),
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 0,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
  }

  return context as unknown as CanvasRenderingContext2D
}

beforeEach(() => {
  if (!('ResizeObserver' in window)) {
    vi.stubGlobal('ResizeObserver', ResizeObserverMock)
  }

  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() =>
    createCanvasContextStub(),
  )
})

afterEach(() => {
  // Unmount first so effect cleanups run while the test's mocks and timers still exist.
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})
