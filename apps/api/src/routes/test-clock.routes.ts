import { testRoutes } from '@beltwork/contracts'
import type { FastifyInstance } from 'fastify'
import type { OffsetClock } from '../clock.js'
import { registerContractRoute } from '../http/contract-route.js'

const MS_PER_SECOND = 1000

/** For the end-to-end tests. It reads no session: the clock belongs to the whole process. */
export function registerTestClockRoutes(app: FastifyInstance, testClock: OffsetClock): void {
  registerContractRoute(app, testRoutes.advanceClock, (request, _reply, { body }) => {
    testClock.advance(body.seconds * MS_PER_SECOND)
    const now = testClock.now()
    const offsetSeconds = testClock.offsetMs() / MS_PER_SECOND
    request.log.warn(
      { advancedSeconds: body.seconds, offsetSeconds, now: now.toISOString() },
      'test_clock_advanced',
    )
    return { now: now.toISOString(), offset_seconds: offsetSeconds }
  })
}
