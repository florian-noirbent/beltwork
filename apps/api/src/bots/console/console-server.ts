import { createHash, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { isAuthorizedScrape } from '../../observability/metrics-auth.js'
import { PROMETHEUS_CONTENT_TYPE } from '../../observability/metrics-registry.js'
import { METRICS_PATH } from '../../observability/metrics-server.js'
import type { AppLogger, AppServices } from '../../types/api.js'
import {
  botPage,
  callsPage,
  CONSOLE_STYLE,
  overviewPage,
  page,
  sessionPage,
} from './console-pages.js'
import {
  listAiCalls,
  listBots,
  listSessionsOfBot,
  readBot,
  readSession,
  summariseActions,
  summariseAiCalls,
} from './console-queries.js'
import { html } from './html.js'

const DAY_MS = 24 * 60 * 60 * 1000
const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}'
const BOT_PATH = new RegExp(`^/bots/(${UUID})$`)
const SESSION_PATH = new RegExp(`^/sessions/(${UUID})$`)

export type BotsConsoleOptions = {
  services: AppServices
  /** Port to listen on. `0` picks a free port (tests). */
  port: number
  /** `BOTS_CONSOLE_TOKEN`: the password of every page. */
  token: string
  logger: AppLogger
}

/** A running operator console. */
export type BotsConsole = {
  /** The port it listens on. */
  port: number
  /** Stops listening and closes its connections. */
  close: () => Promise<void>
}

type Answer = { readonly status: number; readonly type: string; readonly body: string }

const HTML_TYPE = 'text/html; charset=utf-8'

function digest(value: string): Buffer {
  return createHash('sha256').update(value).digest()
}

/**
 * Whether a request carries the console's password: HTTP Basic, whatever the user name. The time of
 * the comparison does not depend on the sent value.
 */
function hasPassword(authorization: string | undefined, token: string): boolean {
  const encoded = /^Basic (\S+)$/i.exec(authorization ?? '')?.[1]
  if (encoded === undefined) {
    return false
  }
  const credentials = Buffer.from(encoded, 'base64').toString('utf8')
  const separator = credentials.indexOf(':')
  return separator >= 0 && timingSafeEqual(digest(credentials.slice(separator + 1)), digest(token))
}

/**
 * Starts the operator console of the bots process (ADR-0015): read-only pages that show every bot
 * with its memory, strategy and sessions, and for each session its actions and its model calls with
 * the full prompt and answer. `GET /metrics` serves the metrics of the process behind
 * `METRICS_TOKEN`, like the worker's metrics server; every other page needs the console's password.
 *
 * It names the accounts that are bots, so its port must stay private. Its pages hold no script, and
 * everything they show is escaped, since prompts quote what players write in the chat.
 *
 * @param options Services, port, password and logger.
 * @returns The console, once it listens.
 */
export async function startBotsConsole(options: BotsConsoleOptions): Promise<BotsConsole> {
  const { services, token, logger } = options
  const { db } = services

  async function route(url: URL): Promise<Answer | null> {
    const { pathname, searchParams } = url
    const asPage = (body: string): Answer => ({ status: 200, type: HTML_TYPE, body })
    if (pathname === '/') {
      const since = new Date(services.clock.now().getTime() - DAY_MS)
      const [bots, calls, actions] = await Promise.all([
        listBots(db),
        summariseAiCalls(db, since),
        summariseActions(db, since),
      ])
      return asPage(overviewPage({ bots, calls, actions }))
    }
    if (pathname === '/style.css') {
      return { status: 200, type: 'text/css; charset=utf-8', body: CONSOLE_STYLE }
    }
    if (pathname === '/calls') {
      const filter = { purpose: searchParams.get('purpose'), status: searchParams.get('status') }
      return asPage(callsPage(await listAiCalls(db, filter)))
    }
    const playerId = BOT_PATH.exec(pathname)?.[1]
    if (playerId !== undefined) {
      const bot = await readBot(db, playerId)
      return bot === null ? null : asPage(botPage(bot, await listSessionsOfBot(db, playerId)))
    }
    const sessionId = SESSION_PATH.exec(pathname)?.[1]
    if (sessionId !== undefined) {
      const session = await readSession(db, sessionId)
      return session === null ? null : asPage(sessionPage(session))
    }
    return null
  }

  async function answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const target = request.url ?? '/'
    const base = 'http://console'
    const url = URL.canParse(target, base) ? new URL(target, base) : null
    const { authorization } = request.headers
    // A scraper sends the metrics token; a browser signed in to the console sends its password.
    const asksMetrics = request.method === 'GET' && url?.pathname === METRICS_PATH
    const mayRead =
      hasPassword(authorization, token) ||
      (asksMetrics && isAuthorizedScrape(authorization, services.env.METRICS_TOKEN))
    if (!mayRead) {
      response.setHeader('www-authenticate', 'Basic realm="Beltwork bots", charset="UTF-8"')
      send(response, { status: 401, type: 'text/plain; charset=utf-8', body: 'unauthorized' })
      return
    }
    if (asksMetrics) {
      const body = await services.metrics.registry.render()
      send(response, { status: 200, type: PROMETHEUS_CONTENT_TYPE, body })
      return
    }
    const found = request.method === 'GET' && url !== null ? await route(url) : null
    send(
      response,
      found ?? {
        status: 404,
        type: HTML_TYPE,
        body: page('Not found', html`<p>There is nothing here.</p>`),
      },
    )
  }

  const server = createServer((request, response) => {
    answer(request, response).catch((error: unknown) => {
      logger.error({ err: error }, 'bots_console_failed')
      if (response.headersSent) {
        response.destroy()
      } else {
        send(response, { status: 500, type: 'text/plain; charset=utf-8', body: 'internal_error' })
      }
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(options.port, '0.0.0.0', () => {
      server.off('error', reject)
      resolve()
    })
  })
  // Without a listener, an `error` event of the server would end the process.
  server.on('error', (error) => {
    logger.error({ err: error }, 'bots_console_error')
  })
  const { port } = server.address() as AddressInfo
  logger.info({ port }, 'bots_console_listening')

  return {
    port,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()))
        server.closeAllConnections()
      }),
  }
}

function send(response: ServerResponse, { status, type, body }: Answer): void {
  response.writeHead(status, {
    'content-type': type,
    'cache-control': 'no-store',
    'content-security-policy':
      "default-src 'none'; style-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
  })
  response.end(body)
}
