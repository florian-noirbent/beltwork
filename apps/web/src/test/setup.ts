/**
 * Every test starts with fresh browser stubs, and everything a test installs is torn down after it,
 * so no state leaks into the next one.
 */
import '@testing-library/jest-dom/vitest'
import { i18n } from '@lingui/core'
import { cleanup } from '@testing-library/react'
import { afterEach, beforeEach, vi } from 'vitest'
import { forgetSite } from '../features/site/siteCache'
import { createCanvasContextDouble } from './fixtures/canvasContext'

// The source texts, which the macros keep in a test. Here because many modules read theirs at once.
i18n.loadAndActivate({ locale: 'en', messages: {} })

// The library measures text and draws, which the canvas context double cannot answer.
vi.mock('lightweight-charts', async (importOriginal) => {
  const { createChartDouble } = await import('./fixtures/lightweightCharts')
  return {
    ...(await importOriginal<typeof import('lightweight-charts')>()),
    createChart: vi.fn(() => createChartDouble()),
  }
})

class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  if (!('ResizeObserver' in window)) {
    vi.stubGlobal('ResizeObserver', ResizeObserverMock)
  }

  // jsdom has no layout, so it implements neither.
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
  Element.prototype.scrollIntoView = () => undefined
  // jsdom knows no pointer that an event of a test names.
  Element.prototype.setPointerCapture = () => undefined

  // jsdom does not implement canvas rendering: every canvas gets a fresh 2D context double.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () => createCanvasContextDouble().context,
  )
})

afterEach(() => {
  // Unmount first so effect cleanups run while the test's mocks and timers still exist.
  cleanup()
  forgetSite()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})
