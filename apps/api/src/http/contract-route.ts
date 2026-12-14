import {
  UNAUTHORIZED_ERROR_CODE,
  type RouteContract,
  type RouteInputs,
  type RouteResponses,
  type RouteSuccessResponse,
} from '@beltwork/contracts'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { z } from 'zod'
import { invalidPayload, parseRouteInputs } from './validation.js'

/**
 * Typed Fastify routes built from the route contracts of `@beltwork/contracts`.
 *
 * `registerContractRoute` serves a handler at the method and path of its contract and runs, before
 * the handler, the steps every route shares:
 *
 * 1. Authentication, for a route registered with `authenticate`: no session answers
 *    `401 unauthorized`, before any input is read.
 * 2. Input validation: the contract's `params`, `query` and `body`, in that order. Any invalid
 *    input answers `400 invalid_payload`, with the issues of every invalid input in `details`.
 *
 * The handler then gets the parsed inputs. What it returns is sent as the `200` body, so its
 * return type is the contract's `200` body; any other status goes through
 * `reply.code(status).send(body)`, which only accepts the body the contract declares for that
 * status. Returning an error body without its status does not compile.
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
  | RouteSuccessResponse<Route>
  | ContractRouteReply<Route>

/**
 * Third argument of a handler: the parsed inputs of the request, and the session found by
 * `authenticate` (`undefined` for a route registered without it).
 */
export type ContractRouteInput<
  Route extends RouteContract,
  Auth = undefined,
> = RouteInputs<Route> & {
  auth: Auth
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
   * Called before the inputs are validated. `null` answers `401 unauthorized`; any other value
   * is passed to the handler as `input.auth`.
   */
  authenticate: Authenticate<Auth>
}

/**
 * Registers a handler at the method and path of a route contract, so the served routes and
 * `apiRoutes` in `@beltwork/contracts` cannot drift apart, and validates the contract's inputs
 * before the handler runs.
 *
 * @param app Fastify instance.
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
    handler: async (request, reply) => {
      let auth: unknown
      if (options) {
        auth = await options.authenticate(request)
        if (auth === null) {
          return reply.code(401).send({ error: UNAUTHORIZED_ERROR_CODE })
        }
      }

      const inputs = parseRouteInputs(route, request)
      if (!inputs.success) {
        return reply.code(400).send(invalidPayload(inputs.details))
      }

      return forward(request, reply, { ...inputs.data, auth })
    },
  })
}
