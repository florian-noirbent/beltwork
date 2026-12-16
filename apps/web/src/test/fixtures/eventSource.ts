import { vi } from 'vitest'

/** A stand-in of the browser's `EventSource`, driven by the test. */
export type FakeEventSource = EventTarget & {
  readonly url: string
  readonly withCredentials: boolean
  readyState: number
  close: () => void
  /** The API answered `200 text/event-stream`. */
  open: () => void
  /** The API sent the event `name` with `data` (an object is sent as JSON). */
  emit: (name: string, data: unknown) => void
  /** The API refused the stream (`401`, `429`, a `5xx`): the browser gives it up. */
  refuse: () => void
  /** The open stream broke: the browser opens it again by itself. */
  drop: () => void
}

/**
 * Replaces the global `EventSource` with a fake for the current test (`vi.stubGlobal`, undone by
 * the shared setup after each test).
 *
 * @returns The fakes the code under test created, in order, and the last one.
 */
export function stubEventSource() {
  const instances: FakeEventSource[] = []

  class StubEventSource extends EventTarget implements FakeEventSource {
    static readonly CONNECTING = 0
    static readonly OPEN = 1
    static readonly CLOSED = 2
    readonly url: string
    readonly withCredentials: boolean
    readyState = StubEventSource.CONNECTING

    constructor(url: string, init?: EventSourceInit) {
      super()
      this.url = url
      this.withCredentials = init?.withCredentials ?? false
      instances.push(this)
    }

    close() {
      this.readyState = StubEventSource.CLOSED
    }

    open() {
      this.readyState = StubEventSource.OPEN
      this.dispatchEvent(new Event('open'))
    }

    emit(name: string, data: unknown) {
      this.dispatchEvent(
        new MessageEvent(name, { data: typeof data === 'string' ? data : JSON.stringify(data) }),
      )
    }

    refuse() {
      this.readyState = StubEventSource.CLOSED
      this.dispatchEvent(new Event('error'))
    }

    drop() {
      this.readyState = StubEventSource.CONNECTING
      this.dispatchEvent(new Event('error'))
    }
  }

  vi.stubGlobal('EventSource', StubEventSource)
  return {
    instances,
    /** The last `EventSource` created. */
    latest(): FakeEventSource {
      const latest = instances.at(-1)
      if (latest === undefined) {
        throw new Error('no EventSource was created')
      }
      return latest
    },
  }
}
