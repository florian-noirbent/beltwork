import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  areEffectsReduced,
  prefersReducedMotion,
  restoreEffectsPreference,
  setEffectsReduced,
} from './motionPreference'

describe('motionPreference', () => {
  afterEach(() => setEffectsReduced(false))

  it('remembers on this device that the player turned the effects down', () => {
    expect(prefersReducedMotion()).toBe(false)
    setEffectsReduced(true)
    expect(prefersReducedMotion()).toBe(true)

    // A new visit starts with a fresh document.
    document.documentElement.removeAttribute('data-effects')
    expect(areEffectsReduced()).toBe(false)
    restoreEffectsPreference()
    expect(areEffectsReduced()).toBe(true)
  })

  it('follows the system too', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    expect(prefersReducedMotion()).toBe(true)
    expect(areEffectsReduced()).toBe(false)
  })
})
