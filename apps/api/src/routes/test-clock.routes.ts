import { testRoutes } from '@beltwork/contracts'
import type { FastifyInstance } from 'fastify'
import type { OffsetClock } from '../clock.js'
import { registerContractRoute } from '../http/contract-route.js'

const MS_PER_SECOND = 1000

/**
 * Registers `POST /v1/test/clock/advance`, which moves the API clock forward by the `seconds` of
 * its body and answers with the new time (roadmap item `P8-04`). The end-to-end tests call it to
 * let a rig fly, a building finish or a freighter arrive without waiting. It reads no session:
 * the clock belongs to the whole process, not to a player.
 *
 * `registerApiRoutes` calls this only when `TEST_CLOCK_ENABLED` is on, so no other API serves the
 * route. Every advance is logged as `test_clock_advanced`.
 *
 * @param app Fastify instance.
 * @param testClock The clock of the process (`AppServices.testClock`).
 */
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
