/**
 * Shared Vitest setup for web tests.
 *
 * Registers DOM-specific matchers and enforces per-test isolation: every test starts with fresh
 * browser stubs, and everything a test installs (spies, fake timers, stubbed globals and environment
 * variables, mounted React trees) is torn down after it, so no state leaks into the next test or file.
 */
import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, beforeEach, vi } from 'vitest'
import { createCanvasContextDouble } from './fixtures/canvasContext'

class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  if (!('ResizeObserver' in window)) {
    vi.stubGlobal('ResizeObserver', ResizeObserverMock)
  }

  // jsdom does not implement canvas rendering: every canvas gets a fresh 2D context double.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () => createCanvasContextDouble().context,
  )
})

afterEach(() => {
  // Unmount first so effect cleanups run while the test's mocks and timers still exist.
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})
