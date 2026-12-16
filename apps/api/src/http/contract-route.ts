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
 * Typed Fastify routes built from the route contracts of `@beltwork/contracts`.
 *
 * `registerContractRoute` serves a handler at the method and path of its contract (and, for a `GET`
 * that is not a `stream` route, the `HEAD` Fastify adds) and runs, before the handler, the steps
 * every route shares:
 *
 * 1. Authentication, for a route registered with `authenticate`: no session throws
 *    `ApiError('unauthorized')`, before any input is read.
 * 2. Input validation: the contract's `params`, `query` and `body`, in that order, then, on an
 *    `idempotent` route, the `Idempotency-Key` header (`http/idempotency.ts`). Any invalid input
 *    throws `ApiError('invalid_payload')`, with the issues of every invalid input as `details`.
 *
 * The handler then gets the parsed inputs, and on an `idempotent` route the request's key as
 * `input.idempotency`, which it hands to the command. What it returns is sent as the `200` body, so its
 * return type is the contract's `200` body. Errors are thrown as `ApiError` and answered by
 * the error handler (`http/error-handler.ts`) with the status of their code. A `DomainError` of
 * `@beltwork/domain` is first turned into the `ApiError` its code maps to
 * (`errors/domain-error.ts`); one whose code maps to nothing stays a `DomainError`, which the
 * error handler logs and answers `500 internal_error`. An `ApiError` whose
 * body the contract does not declare under its status is a bug: it is rethrown as an
 * `UndeclaredApiError`, which the error handler logs and answers `500 internal_error`, so a route
 * never sends an error its contract does not list. A status whose body is not the error
 * envelope (the `503` of `/ready`) goes through `reply.code(status).send(body)`, which only
 * accepts the body the contract declares for that status. Returning an error body without its
 * status does not compile.
 */

/**
 * Fastify route generic for a contract: the reply body type of each status code comes from the
 * contract's response schemas. Request inputs stay `unknown` on `request`; handlers read them,
 * parsed, from their `input` argument.
 */
export type ContractRouteGeneric<Route extends RouteContract> = {
  Reply: RouteResponses<Route>
}

/** Fastify request of a contract route. */
export type ContractRouteRequest<Route extends RouteContract> = FastifyRequest<
  ContractRouteGeneric<Route>
>

/** Fastify reply of a contract route, typed by status code. */
export type ContractRouteReply<Route extends RouteContract> = FastifyReply<
  ContractRouteGeneric<Route>
>

/**
 * What a contract route handler returns: the `200` body, or the reply it already sent with
 * another status.
 */
export type ContractRouteResult<Route extends RouteContract> =
  RouteSuccessResponse<Route> | ContractRouteReply<Route>

/**
 * Third argument of a handler: the parsed inputs of the request, the session found by
 * `authenticate` (`undefined` for a route registered without it), and the idempotency key of the
 * request (`IdempotencyInput`: `undefined` unless the route is `idempotent`).
 */
export type ContractRouteInput<
  Route extends RouteContract,
  Auth = undefined,
> = RouteInputs<Route> & {
  auth: Auth
  idempotency: IdempotencyInput<Route>
}

/** Handler of a contract route. */
export type ContractRouteHandler<Route extends RouteContract, Auth = undefined> = (
  request: ContractRouteRequest<Route>,
  reply: ContractRouteReply<Route>,
  input: ContractRouteInput<Route, Auth>,
) => ContractRouteResult<Route> | Promise<ContractRouteResult<Route>>

/** Finds the session of a request, or `null` when it has none. */
export type Authenticate<Auth> = (request: FastifyRequest) => Promise<Auth | null>

/** A type no route contract matches, named after the reason. */
type MissingUnauthorized = { 'the contract must declare 401 unauthorized': never }

/**
 * `unknown` when the route declares `401 unauthorized`, so it can be registered with
 * `authenticate`; otherwise a type no route matches, which fails the call.
 */
export type DeclaresUnauthorized<Route extends RouteContract> = Route['responses'] extends {
  readonly 401: infer Schema extends z.ZodType
}
  ? { error: typeof UNAUTHORIZED_ERROR_CODE } extends z.infer<Schema>
    ? unknown
    : MissingUnauthorized
  : MissingUnauthorized

/** Options of a route that needs a session. */
export type ContractRouteOptions<Auth> = {
  /**
   * Called before the inputs are validated. `null` throws `ApiError('unauthorized')`; any
   * other value is passed to the handler as `input.auth`.
   */
  authenticate: Authenticate<Auth>
}

/**
 * Registers a handler at the method and path of a route contract, so the served routes and
 * `apiRoutes` in `@beltwork/contracts` cannot drift apart, and validates the contract's inputs
 * before the handler runs.
 *
 * @param app Fastify instance, with `registerErrorHandler` installed so the errors thrown here and
 * by the handler are answered with their status.
 * @param route Contract of the route, from `apiRoutes`.
 * @param handler Handler typed with the contract's inputs and responses.
 * @param options `authenticate`, for a route that needs a session.
 */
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
  // The overloads type the handler against the contract; this body only forwards to it the
  // request and reply Fastify gives, and the inputs parsed with the same contract.
  const forward = handler as (
    request: FastifyRequest,
    reply: FastifyReply,
    input: unknown,
  ) => unknown

  app.route({
    method: route.method,
    url: route.path,
    // Fastify serves a `HEAD` beside every `GET` by running its handler. A `HEAD` of a stream would
    // open a stream for nothing, outside the origin check and the rate limit of stream routes.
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

/**
 * Checks whether a route contract declares the response of an `ApiError`: the schema of its
 * status accepts its body.
 *
 * @param route Contract of the route.
 * @param error Error thrown while handling a request of the route.
 * @returns `true` when the contract declares the error.
 */
function declaresError(route: RouteContract, error: ApiError): boolean {
  return route.responses[error.status]?.safeParse(error.body).success === true
}

/**
 * An `ApiError` thrown by a route whose contract does not declare it. It is not an `ApiError`, so
 * the error handler treats it as unexpected: it logs it, with the original error as `cause`, and
 * answers `500 internal_error`.
 */
export class UndeclaredApiError extends Error {
  constructor(route: RouteContract, cause: ApiError) {
    super(
      `${route.method} ${route.path} threw ${cause.status} ${cause.code}, which its contract does not declare`,
      { cause },
    )
    this.name = 'UndeclaredApiError'
  }
}
