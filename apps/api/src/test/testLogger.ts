import { vi } from 'vitest'
import type { AppLogger } from '../types/api.js'

export function createTestLogger() {
  return {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  } satisfies AppLogger
}
