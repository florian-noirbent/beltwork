import { apiRoutes, STREAM_LIMIT_REACHED_ERROR_CODE } from '@beltwork/contracts'
import type { FastifyInstance } from 'fastify'
import { PassThrough } from 'node:stream'
import { ApiError } from '../errors/api-error.js'
import { registerContractRoute, type ContractRouteHandler } from '../http/contract-route.js'
import { sendEventStream } from '../http/server-sent-events.js'
import { requireSession } from '../http/session.js'
import { findRequestSession } from '../services/auth.service.js'
import type { AppServices, ResolvedAuthSession } from '../types/api.js'

const routes = apiRoutes.stream

/**
 * Registers `GET /v1/stream`, the live update stream of a session (ADR-0014).
 *
 * Before the handler, the shared hooks refuse an `Origin` the API does not serve
 * (`403 origin_not_allowed`, `securityPlugin`) and count the opening on the `stream` rate-limit
 * budget (`429 rate_limited`), and `requireSession` authenticates the session cookie like any
 * route (`401 unauthorized`), which also records the request as a connection of the player. The
 * handler then opens a stream in `services.liveUpdateStreams` (`429 stream_limit_reached` when the
 * player or the process holds as many as allowed) and answers it as `text/event-stream`. At every
 * heartbeat the stream checks the same cookie again with `findRequestSession`, so the session must
 * still be the same one; the check writes nothing, since a heartbeat is the server's timer and not
 * a connection of the player (an open stream alone keeps nobody present for the "While you were
 * away" summary or the daily active players). When the browser goes away the stream is closed.
 *
 * @param app Fastify instance.
 * @param services App services.
 */
export function registerStreamRoutes(app: FastifyInstance, services: AppServices): void {
  const handleOpen: ContractRouteHandler<typeof routes.open, ResolvedAuthSession> = async (
    request,
    reply,
    { auth },
  ) => {
    const body = new PassThrough()
    const result = await services.liveUpdateStreams.open({
      playerId: auth.playerId,
      sink: {
        write: (message) => body.write(message),
        end: () => body.end(),
      },
      isAuthorized: async () =>
        (await findRequestSession(services, request))?.sessionId === auth.sessionId,
    })
    if (!result.opened) {
      throw new ApiError(STREAM_LIMIT_REACHED_ERROR_CODE)
    }

    // The browser closed the connection, or the server ended the response. A browser that left
    // while the stream opened is gone already.
    if (reply.raw.closed) {
      result.close()
    } else {
      reply.raw.once('close', result.close)
    }
    return sendEventStream(reply, body)
  }

  registerContractRoute(app, routes.open, handleOpen, requireSession(services))
}
