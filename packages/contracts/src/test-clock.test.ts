import { describe, expect, it } from 'vitest'
import { listApiRoutes } from './routes.js'
import {
  advanceTestClockRequestSchema,
  MAX_TEST_CLOCK_ADVANCE_SECONDS,
  testRoutes,
} from './test-clock.js'

describe('testRoutes', () => {
  it('serves under /v1/test/ only, apart from the routes every API serves', () => {
    const servedEverywhere = new Set(
      listApiRoutes().map(({ route }) => `${route.method} ${route.path}`),
    )

    for (const route of Object.values(testRoutes)) {
      expect(route.path).toMatch(/^\/v1\/test\//)
      expect(servedEverywhere.has(`${route.method} ${route.path}`)).toBe(false)
    }
    expect(listApiRoutes().some(({ route }) => route.path.startsWith('/v1/test/'))).toBe(false)
  })

  it('accepts an advance of whole seconds from one second to one week', () => {
    expect(advanceTestClockRequestSchema.safeParse({ seconds: 1 }).success).toBe(true)
    expect(
      advanceTestClockRequestSchema.safeParse({ seconds: MAX_TEST_CLOCK_ADVANCE_SECONDS }).success,
    ).toBe(true)
    expect(advanceTestClockRequestSchema.safeParse({ seconds: 0 }).success).toBe(false)
    expect(advanceTestClockRequestSchema.safeParse({ seconds: 2.5 }).success).toBe(false)
    expect(
      advanceTestClockRequestSchema.safeParse({ seconds: MAX_TEST_CLOCK_ADVANCE_SECONDS + 1 })
        .success,
    ).toBe(false)
  })
})
