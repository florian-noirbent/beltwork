import {
  INVALID_PAYLOAD_ERROR_CODE,
  UNAUTHORIZED_ERROR_CODE,
  type RouteContract,
  type RouteInputs,
  type RouteResponses,
  type RouteSuccessResponse,
} from '@beltwork/contracts'
import { isDomainError } from '@beltwork/domain'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { z } from 'zod'
import { ApiError, isApiError } from '../errors/api-error.js'
import { apiErrorFromDomainError } from '../errors/domain-error.js'
import { idempotentRequest, readIdempotencyKey, type IdempotencyInput } from './idempotency.js'
import { parseRouteInputs } from './validation.js'

/**
 * Typed Fastify routes built from the route contracts of `@beltwork/contracts`. Before the handler,
 * `registerContractRoute` authenticates the request, then validates `params`, `query`, `body` and
 * the `Idempotency-Key`. The value a handler returns is the `200` body.
 *
 * A thrown `ApiError` that the contract does not declare is a bug and answers `500 internal_error`.
 * A `DomainError` is first mapped by `errors/domain-error.ts`. A status whose body is not the error
 * envelope is sent with `reply.code(status).send(body)`.
 */

type ContractRouteGeneric<Route extends RouteContract> = {
  Reply: RouteResponses<Route>
}

type ContractRouteRequest<Route extends RouteContract> = FastifyRequest<ContractRouteGeneric<Route>>

type ContractRouteReply<Route extends RouteContract> = FastifyReply<ContractRouteGeneric<Route>>

/** The `200` body, or the reply already sent with another status. */
type ContractRouteResult<Route extends RouteContract> =
  RouteSuccessResponse<Route> | ContractRouteReply<Route>

/**
 * `auth` is `undefined` for a route registered without `authenticate`, and `idempotency` unless the
 * route is `idempotent`.
 */
type ContractRouteInput<Route extends RouteContract, Auth = undefined> = RouteInputs<Route> & {
  auth: Auth
  idempotency: IdempotencyInput<Route>
}

export type ContractRouteHandler<Route extends RouteContract, Auth = undefined> = (
  request: ContractRouteRequest<Route>,
  reply: ContractRouteReply<Route>,
  input: ContractRouteInput<Route, Auth>,
) => ContractRouteResult<Route> | Promise<ContractRouteResult<Route>>

/** `null` when the request has no session. */
type Authenticate<Auth> = (request: FastifyRequest) => Promise<Auth | null>

/** A type no route contract matches, named after the reason. */
type MissingUnauthorized = { 'the contract must declare 401 unauthorized': never }

/** `unknown` when the route declares `401 unauthorized`, otherwise a type that fails the call. */
type DeclaresUnauthorized<Route extends RouteContract> = Route['responses'] extends {
  readonly 401: infer Schema extends z.ZodType
}
  ? { error: typeof UNAUTHORIZED_ERROR_CODE } extends z.infer<Schema>
    ? unknown
    : MissingUnauthorized
  : MissingUnauthorized

export type ContractRouteOptions<Auth> = {
  /** Called before the inputs are validated. The handler gets the result as `input.auth`. */
  authenticate: Authenticate<Auth>
}

/** Serves a handler at the method and path of its contract and validates its inputs first. */
export function registerContractRoute<Route extends RouteContract>(
  app: FastifyInstance,
  route: Route,
  handler: NoInfer<ContractRouteHandler<Route>>,
): void
export function registerContractRoute<Route extends RouteContract, Auth>(
  app: FastifyInstance,
  route: Route & DeclaresUnauthorized<Route>,
  handler: NoInfer<ContractRouteHandler<Route, Auth>>,
  options: ContractRouteOptions<Auth>,
): void
export function registerContractRoute(
  app: FastifyInstance,
  route: RouteContract,
  handler: (...args: never[]) => unknown,
  options?: ContractRouteOptions<unknown>,
): void {
  // The overloads type the handler against the contract. This body only forwards to it.
  const forward = handler as (
    request: FastifyRequest,
    reply: FastifyReply,
    input: unknown,
  ) => unknown

  app.route({
    method: route.method,
    url: route.path,
    // Fastify serves a `HEAD` by running the `GET` handler, which would open a stream for nothing.
    exposeHeadRoute: route.stream !== true,
    handler: async (request, reply) => {
      try {
        let auth: unknown
        if (options) {
          auth = await options.authenticate(request)
          if (auth === null) {
            throw new ApiError(UNAUTHORIZED_ERROR_CODE)
          }
        }

        const inputs = parseRouteInputs(route, request)
        const key = route.idempotent
          ? readIdempotencyKey(request.headers)
          : ({ success: true, key: null } as const)
        if (!inputs.success || !key.success) {
          throw new ApiError(INVALID_PAYLOAD_ERROR_CODE, [
            ...(inputs.success ? [] : inputs.details),
            ...(key.success ? [] : key.details),
          ])
        }

        const idempotency = route.idempotent
          ? key.key === null
            ? null
            : idempotentRequest(route, key.key, inputs.data)
          : undefined
        return await forward(request, reply, { ...inputs.data, auth, idempotency })
      } catch (thrown) {
        const error = (isDomainError(thrown) && apiErrorFromDomainError(thrown)) || thrown
        if (isApiError(error) && !declaresError(route, error)) {
          throw new UndeclaredApiError(route, error)
        }
        throw error
      }
    },
  })
}

function declaresError(route: RouteContract, error: ApiError): boolean {
  return route.responses[error.status]?.safeParse(error.body).success === true
}

/**
 * An `ApiError` that the route's contract does not declare. It is not an `ApiError`, so the error
 * handler logs it and answers `500 internal_error`.
 */
class UndeclaredApiError extends Error {
  constructor(route: RouteContract, cause: ApiError) {
    super(
      `${route.method} ${route.path} threw ${cause.status} ${cause.code}, which its contract does not declare`,
      { cause },
    )
    this.name = 'UndeclaredApiError'
  }
}
