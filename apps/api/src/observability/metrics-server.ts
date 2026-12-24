import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { AppLogger } from '../types/api.js'
import { isAuthorizedScrape } from './metrics-auth.js'
import { PROMETHEUS_CONTENT_TYPE, type MetricsRegistry } from './metrics-registry.js'

/** The same as the API's. */
export const METRICS_PATH = '/metrics'

type MetricsServerOptions = {
  registry: Pick<MetricsRegistry, 'render'>
  /** `0` picks a free port. */
  port: number
  /** Every interface by default. */
  host?: string
  /** When set, a scrape must send it as a bearer token. */
  token: string | undefined
  logger: AppLogger
}

export type MetricsServer = {
  port: number
  close: () => Promise<void>
}

function sendJson(response: ServerResponse, status: number, body: object): void {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  response.end(JSON.stringify(body))
}

/**
 * Serves `GET /metrics` for a process without an HTTP server of its own. Nothing a request sends
 * can end the process: the path is compared as text, since `new URL` throws for a target such as
 * `//`.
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
