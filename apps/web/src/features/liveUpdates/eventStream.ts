import { apiRoutes } from '@beltwork/contracts'
import { apiBaseUrl, apiFetch } from '../../api/apiFetch'
import { isNativeApp } from '../../native/nativeApp'

/** The part of `EventSource` that the live updates use. */
export type EventStream = EventTarget & Pick<EventSource, 'readyState' | 'close'>

/** The numbers of `EventSource`, which a browser may lack. */
export const STREAM_CONNECTING = 0
export const STREAM_OPEN = 1
export const STREAM_CLOSED = 2

/** The API sends a heartbeat every 25 seconds, so a stream this quiet has lost its network. */
export const SILENCE_LIMIT_MS = 70_000

export function liveUpdatesUrl(): string {
  return `${apiBaseUrl()}${apiRoutes.stream.open.path}`
}

export function canStream(): boolean {
  return isNativeApp() || typeof EventSource !== 'undefined'
}

/** The apps send their session in a header, which `EventSource` cannot. */
export function openLiveUpdates(): EventStream {
  return isNativeApp()
    ? new FetchEventStream(apiRoutes.stream.open.path)
    : new EventSource(liveUpdatesUrl(), { withCredentials: true })
}

/**
 * A Server-Sent Events stream read with `fetch`. It never opens again by itself: when it ends, it is
 * closed and sends `error`.
 */
export class FetchEventStream extends EventTarget {
  readyState: number = STREAM_CONNECTING
  private readonly controller = new AbortController()
  private silenceTimer: ReturnType<typeof setTimeout> | undefined

  constructor(path: string) {
    super()
    void this.read(path)
  }

  close(): void {
    this.readyState = STREAM_CLOSED
    clearTimeout(this.silenceTimer)
    this.controller.abort()
  }

  private async read(path: string): Promise<void> {
    try {
      this.expectData()
      const response = await apiFetch(path, {
        headers: { accept: 'text/event-stream' },
        cache: 'no-store',
        signal: this.controller.signal,
      })
      if (response.ok && response.body !== null && !this.isClosed()) {
        this.readyState = STREAM_OPEN
        this.dispatchEvent(new Event('open'))
        await this.readEvents(response.body)
      }
    } catch {
      // A lost network, or `close`.
    }
    if (!this.isClosed()) {
      this.close()
      this.dispatchEvent(new Event('error'))
    }
  }

  private isClosed(): boolean {
    return this.readyState === STREAM_CLOSED
  }

  private expectData(): void {
    clearTimeout(this.silenceTimer)
    this.silenceTimer = setTimeout(() => this.controller.abort(), SILENCE_LIMIT_MS)
  }

  private async readEvents(body: ReadableStream<Uint8Array>): Promise<void> {
    const reader = body.getReader()
    const decoder = new TextDecoder()
    let pending = ''
    for (;;) {
      const { done, value } = await reader.read()
      if (done || this.isClosed()) {
        return
      }
      this.expectData()
      pending += decoder.decode(value, { stream: true })
      const blocks = pending.split('\n\n')
      pending = blocks.pop() ?? ''
      for (const block of blocks) {
        this.dispatchBlock(block)
      }
    }
  }

  /** As the API writes it (`http/server-sent-events.ts`). A heartbeat or `retry:` has no data. */
  private dispatchBlock(block: string): void {
    let name = 'message'
    const data: string[] = []
    for (const line of block.split('\n')) {
      const [, field, value] = line.match(/^(event|data): ?(.*)$/) ?? []
      if (field === 'event') {
        name = value ?? ''
      } else if (field === 'data') {
        data.push(value ?? '')
      }
    }
    if (data.length > 0) {
      this.dispatchEvent(new MessageEvent(name, { data: data.join('\n') }))
    }
  }
}
