import { vi } from 'vitest'
import type { AppLogger } from '../types/api.js'

/**
 * Creates a logger whose methods are Vitest mocks, so tests can assert on log calls.
 *
 * @returns Logger usable as `AppServices['logger']`.
 */
export function createTestLogger() {
  return {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  } satisfies AppLogger
}
