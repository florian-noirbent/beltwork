import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { AppLogger } from '../types/api.js'
import { isAuthorizedScrape } from './metrics-auth.js'
import { PROMETHEUS_CONTENT_TYPE, type MetricsRegistry } from './metrics-registry.js'

/** Path at which a metrics server answers, the same as the API's `GET /metrics`. */
export const METRICS_PATH = '/metrics'

export type MetricsServerOptions = {
  registry: Pick<MetricsRegistry, 'render'>
  /** Port to listen on. `0` picks a free port (tests). */
  port: number
  /** Address to listen on. Defaults to every interface. */
  host?: string
  /** `METRICS_TOKEN`: when set, a scrape must send it as a bearer token. */
  token: string | undefined
  logger: AppLogger
}

/** A running metrics server. */
export type MetricsServer = {
  /** The port it listens on. */
  port: number
  /** Stops listening and closes its connections. */
  close: () => Promise<void>
}

function sendJson(response: ServerResponse, status: number, body: object): void {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  response.end(JSON.stringify(body))
}

/**
 * Starts a plain HTTP server that answers `GET /metrics` with the registry's metrics, for a
 * process that has no HTTP server of its own: the worker. It answers like the API's route: `401
 * {"error":"unauthorized"}` without the token, `404 {"error":"not_found"}` on any other method or
 * path. A failed render answers `500 {"error":"internal_error"}` and is logged.
 *
 * It uses `node:http` rather than Fastify, since it serves one route with no input. Nothing a
 * request sends can end the process: the path is compared as text (a request target such as `//`
 * is not a URL that `new URL` parses), any error of `answer` is logged and answered `500`, and an
 * error of the listening server (no file descriptor left for a connection, for example) is
 * logged as `metrics_server_error`.
 *
 * @param options Registry, port, host, token and logger.
 * @returns The server, once it listens.
 */
export async function startMetricsServer(options: MetricsServerOptions): Promise<MetricsServer> {
  const { registry, token, logger } = options

  async function answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const [path] = (request.url ?? '').split('?', 1)
    if (request.method !== 'GET' || path !== METRICS_PATH) {
      sendJson(response, 404, { error: 'not_found' })
      return
    }
    if (!isAuthorizedScrape(request.headers.authorization, token)) {
      sendJson(response, 401, { error: 'unauthorized' })
      return
    }
    const body = await registry.render()
    response.writeHead(200, { 'content-type': PROMETHEUS_CONTENT_TYPE })
    response.end(body)
  }

  const server = createServer((request, response) => {
    answer(request, response).catch((error: unknown) => {
      logger.error({ err: error }, 'metrics_render_failed')
      if (response.headersSent) {
        response.destroy()
      } else {
        sendJson(response, 500, { error: 'internal_error' })
      }
    })
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(options.port, options.host ?? '0.0.0.0', () => {
      server.off('error', reject)
      resolve()
    })
  })
  // Without a listener, an `error` event of the server would end the process.
  server.on('error', (error) => {
    logger.error({ err: error }, 'metrics_server_error')
  })

  const { port } = server.address() as AddressInfo
  logger.info({ port }, 'metrics_server_listening')

  return {
    port,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()))
        server.closeAllConnections()
      }),
  }
}
