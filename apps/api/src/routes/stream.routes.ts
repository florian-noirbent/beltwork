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
 * `GET /v1/stream` (ADR-0014). Every heartbeat checks the cookie again without recording a
 * connection: an open stream alone must not keep a player present for the away summary or the daily
 * active players.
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

    // A browser that left while the stream opened is gone already.
    if (reply.raw.closed) {
      result.close()
    } else {
      reply.raw.once('close', result.close)
    }
    return sendEventStream(reply, body)
  }

  registerContractRoute(app, routes.open, handleOpen, requireSession(services))
}
