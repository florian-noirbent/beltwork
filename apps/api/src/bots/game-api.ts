import type { GameApi, GameReply, GameRequest } from '@beltwork/bots'
import { IDEMPOTENCY_KEY_HEADER, type RouteContract } from '@beltwork/contracts'
import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'

/** How the requests of one bot are sent. */
export type InjectedGameApiOptions = {
  /** The API's server, which need not listen. */
  readonly app: Pick<FastifyInstance, 'inject'>
  /** The `Cookie` header of the bot's session. */
  readonly cookie: string
  /** The client address the rate limits count the bot under. */
  readonly remoteAddress: string
}

/** The inputs of a request as this adapter reads them, whatever the route. */
type AnyInputs = {
  readonly params?: Readonly<Record<string, unknown>>
  readonly query?: Readonly<Record<string, unknown>>
  readonly body?: unknown
}

/**
 * The game API over requests injected into the process's own Fastify instance (`app.inject`):
 * the same routes, validation, locks and rate limits as a browser's request, without a socket.
 *
 * It knows no route: the method, the path, the inputs and the answers all come from the contract,
 * so a route added later works as it is.
 *
 * @param options The server, the session cookie and the client address.
 * @returns The game API of one bot.
 */
export function createInjectedGameApi(options: InjectedGameApiOptions): GameApi {
  return {
    async request<Route extends RouteContract>(route: Route, inputs: GameRequest<Route>) {
      const { params, query, body } = inputs as AnyInputs
      const response = await options.app.inject({
        method: route.method,
        url: buildPath(route.path, params) + buildQuery(query),
        remoteAddress: options.remoteAddress,
        headers: {
          cookie: options.cookie,
          ...(route.idempotent ? { [IDEMPOTENCY_KEY_HEADER]: randomUUID() } : {}),
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
      })

      const name = `${route.method} ${route.path}`
      const schema = route.responses[response.statusCode]
      if (schema === undefined) {
        throw new Error(
          `${name} answered ${response.statusCode}, which its contract does not declare`,
        )
      }
      const parsed = schema.safeParse(response.body === '' ? undefined : response.json())
      if (!parsed.success) {
        throw new Error(
          `${name} answered ${response.statusCode} with a body its contract does not declare`,
          { cause: parsed.error },
        )
      }
      // The status is a key of the contract's responses and the body was parsed with its schema.
      return { status: response.statusCode, body: parsed.data } as unknown as GameReply<Route>
    },
  }
}

/** Fills the `:name` segments of a path pattern. */
function buildPath(pattern: string, params: AnyInputs['params'] = {}): string {
  return pattern.replace(/:([A-Za-z]\w*)/g, (_segment, name: string) => {
    const value = params[name]
    if (value === undefined) {
      throw new Error(`the path ${pattern} needs the parameter ${name}`)
    }
    return encodeURIComponent(scalarText(name, value))
  })
}

/** The text of a path or query value. An object has none that a route could read. */
function scalarText(name: string, value: unknown): string {
  if (typeof value === 'string') {
    return value
  }
  if (typeof value === 'number' || typeof value === 'bigint' || typeof value === 'boolean') {
    return value.toString()
  }
  throw new Error(`the parameter ${name} is not a text, a number or a boolean`)
}

/** Writes a query string, with one pair per item of a list and none for an `undefined` value. */
function buildQuery(query: AnyInputs['query'] = {}): string {
  const search = new URLSearchParams()
  for (const [name, value] of Object.entries(query)) {
    for (const item of Array.isArray(value) ? (value as unknown[]) : [value]) {
      if (item !== undefined) {
        search.append(name, scalarText(name, item))
      }
    }
  }
  const text = search.toString()
  return text === '' ? '' : `?${text}`
}

/**
 * The client address of a bot, so that each bot has rate-limit budgets of its own like each
 * player's home. The limiter counts an IPv6 client by its first 64 bits, so the address is a
 * unique local one (`fd00::/8`, never routed) whose first 64 bits come from the player id.
 *
 * @param playerId The bot's player id, a UUID.
 * @returns The address.
 */
export function botRemoteAddress(playerId: string): string {
  const hex = `fd${playerId.replaceAll('-', '').slice(0, 14)}`
  return `${hex.slice(0, 4)}:${hex.slice(4, 8)}:${hex.slice(8, 12)}:${hex.slice(12, 16)}::1`
}
