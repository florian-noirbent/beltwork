import { describe, expect, it } from 'vitest'
import { selectClock } from './app-services.js'
import { systemClock } from './clock.js'
import { createTestClock, TEST_CLOCK_START } from './test/testClock.js'

describe('selectClock', () => {
  it('uses the base clock and no test clock when TEST_CLOCK_ENABLED is off', () => {
    const base = createTestClock()

    expect(selectClock(false, base)).toEqual({ clock: base, testClock: null })
    expect(selectClock(false)).toEqual({ clock: systemClock, testClock: null })
  })

  it('gives the services one offset clock, which the test clock route moves', () => {
    const { clock, testClock } = selectClock(true, createTestClock())

    expect(testClock).not.toBeNull()
    expect(clock).toBe(testClock)
    testClock?.advance(60_000)
    expect(clock.now()).toEqual(new Date(TEST_CLOCK_START.getTime() + 60_000))
  })
})
