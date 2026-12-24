import type { GameApi, GameReply, GameRequest } from '@beltwork/bots'
import { IDEMPOTENCY_KEY_HEADER, type RouteContract } from '@beltwork/contracts'
import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'

type InjectedGameApiOptions = {
  /** It need not listen. */
  readonly app: Pick<FastifyInstance, 'inject'>
  readonly cookie: string
  /** The address the rate limits count the bot under. */
  readonly remoteAddress: string
}

type AnyInputs = {
  readonly params?: Readonly<Record<string, unknown>>
  readonly query?: Readonly<Record<string, unknown>>
  readonly body?: unknown
}

/**
 * Injects requests into the process's own Fastify instance: the same routes, validation, locks and
 * rate limits as a browser's request, without a socket.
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

function buildPath(pattern: string, params: AnyInputs['params'] = {}): string {
  return pattern.replace(/:([A-Za-z]\w*)/g, (_segment, name: string) => {
    const value = params[name]
    if (value === undefined) {
      throw new Error(`the path ${pattern} needs the parameter ${name}`)
    }
    return encodeURIComponent(scalarText(name, value))
  })
}

/** Throws for an object, which no route could read. */
function scalarText(name: string, value: unknown): string {
  if (typeof value === 'string') {
    return value
  }
  if (typeof value === 'number' || typeof value === 'bigint' || typeof value === 'boolean') {
    return value.toString()
  }
  throw new Error(`the parameter ${name} is not a text, a number or a boolean`)
}

/** One pair per item of a list, none for `undefined`. */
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
 * Gives each bot rate-limit budgets of its own. The limiter counts an IPv6 client by its first 64
 * bits, so these come from the player id, in the unique local range `fd00::/8`.
 */
export function botRemoteAddress(playerId: string): string {
  const hex = `fd${playerId.replaceAll('-', '').slice(0, 14)}`
  return `${hex.slice(0, 4)}:${hex.slice(4, 8)}:${hex.slice(8, 12)}:${hex.slice(12, 16)}::1`
}
