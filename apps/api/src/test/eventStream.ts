import { apiRoutes } from '@beltwork/contracts'

/** Its `data:` is parsed as JSON. */
type ReadEvent = { readonly event: string; readonly data: unknown }

/** Read as it arrives. */
export type TestEventStream = {
  readonly response: Response
  /** As sent, without the blank line that ends each. */
  readonly messages: readonly string[]
  /** The messages with an `event:` field, in order. */
  readonly events: readonly ReadEvent[]
  /** Whether the server ended the stream. */
  readonly ended: () => boolean
  close: () => void
}

function parseEvent(message: string): ReadEvent | null {
  const fields = new Map<string, string>()
  for (const line of message.split('\n')) {
    const separator = line.indexOf(': ')
    if (separator > 0) {
      fields.set(line.slice(0, separator), line.slice(separator + 2))
    }
  }
  const event = fields.get('event')
  const data = fields.get('data')
  return event === undefined || data === undefined
    ? null
    : { event, data: JSON.parse(data) as unknown }
}

/** Reads the body in the background. A response that is not `200` is returned with nothing read. */
export async function openTestEventStream(
  baseUrl: string,
  headers: Record<string, string> = {},
): Promise<TestEventStream> {
  const controller = new AbortController()
  const response = await fetch(`${baseUrl}${apiRoutes.stream.open.path}`, {
    headers,
    signal: controller.signal,
  })
  const messages: string[] = []
  const events: ReadEvent[] = []
  let ended = response.status !== 200

  if (response.status === 200 && response.body !== null) {
    const reader: ReadableStreamDefaultReader<Uint8Array> = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    void (async () => {
      try {
        for (;;) {
          const { done, value } = await reader.read()
          if (done) {
            break
          }
          buffer += decoder.decode(value, { stream: true })
          for (let end = buffer.indexOf('\n\n'); end >= 0; end = buffer.indexOf('\n\n')) {
            const message = buffer.slice(0, end)
            buffer = buffer.slice(end + 2)
            messages.push(message)
            const event = parseEvent(message)
            if (event !== null) {
              events.push(event)
            }
          }
        }
      } catch {
        // Aborted by `close`.
      } finally {
        ended = true
      }
    })()
  }

  return {
    response,
    messages,
    events,
    ended: () => ended,
    close: () => controller.abort(),
  }
}
