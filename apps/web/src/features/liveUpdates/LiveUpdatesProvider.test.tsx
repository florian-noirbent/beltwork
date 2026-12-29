import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { stubEventSource } from '../../test/fixtures/eventSource'
import { liveUpdatesUrl } from './eventStream'
import { LiveUpdatesProvider } from './LiveUpdatesProvider'
import { LIVE_UPDATES_RETRY_DELAYS_MS, liveUpdatesRetryDelayMs } from './liveUpdatesTransport'
import { useLiveUpdateEvent, useLiveUpdates } from './useLiveUpdates'

/** And tells the listeners. */
function setVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
  document.dispatchEvent(new Event('visibilitychange'))
}

const CHAT_EVENT = {
  message: {
    id: 2,
    author_id: null,
    author_name: 'Ada',
    body: 'hello',
    sent_at: '2026-03-11T18:00:00.000Z',
    is_own: false,
  },
  previous_id: 1,
}

/** And records the events the stream hands on. */
function Probe({ onEvent }: { onEvent: (name: string, data: unknown) => void }) {
  const { status } = useLiveUpdates()
  useLiveUpdateEvent('journal', (data) => onEvent('journal', data))
  useLiveUpdateEvent('chat', (data) => onEvent('chat', data))
  return <p>status: {status}</p>
}

function renderProvider(onEvent: (name: string, data: unknown) => void = () => {}) {
  return render(
    <LiveUpdatesProvider>
      <Probe onEvent={onEvent} />
    </LiveUpdatesProvider>,
  )
}

afterEach(() => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
})

describe('LiveUpdatesProvider', () => {
  it('is unavailable in a browser without EventSource, and outside the provider', () => {
    vi.stubGlobal('EventSource', undefined)
    renderProvider()
    expect(screen.getByText('status: unavailable')).toBeInTheDocument()

    const { unmount } = render(<Probe onEvent={() => {}} />)
    expect(screen.getAllByText('status: unavailable')).toHaveLength(2)
    unmount()
  })

  it('opens the stream with the session cookie and hands each parsed event to its listeners', () => {
    const sources = stubEventSource()
    const onEvent = vi.fn()
    renderProvider(onEvent)

    const source = sources.latest()
    expect(source.url).toBe(liveUpdatesUrl())
    expect(source.withCredentials).toBe(true)
    expect(screen.getByText('status: connecting')).toBeInTheDocument()

    act(() => source.open())
    expect(screen.getByText('status: open')).toBeInTheDocument()

    act(() => {
      source.emit('journal', {})
      source.emit('chat', CHAT_EVENT)
    })
    expect(onEvent.mock.calls).toEqual([
      ['journal', {}],
      ['chat', CHAT_EVENT],
    ])
  })

  it('hands on an event with a field that a later version of the API added, without the field', () => {
    const sources = stubEventSource()
    const onEvent = vi.fn()
    renderProvider(onEvent)
    act(() => sources.latest().open())

    act(() => sources.latest().emit('chat', { ...CHAT_EVENT, added_later: 1 }))

    expect(onEvent.mock.calls).toEqual([['chat', CHAT_EVENT]])
  })

  it('drops an event whose data does not match its contract', () => {
    const sources = stubEventSource()
    const onEvent = vi.fn()
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    renderProvider(onEvent)
    act(() => sources.latest().open())

    act(() => {
      sources.latest().emit('chat', {})
      sources.latest().emit('journal', 'not json')
    })

    expect(onEvent).not.toHaveBeenCalled()
    expect(consoleError).toHaveBeenCalledTimes(2)
  })

  it('lets the browser reconnect a stream that broke, and reports it as connecting meanwhile', () => {
    vi.useFakeTimers()
    const sources = stubEventSource()
    renderProvider()
    act(() => sources.latest().open())

    act(() => sources.latest().drop())
    expect(screen.getByText('status: connecting')).toBeInTheDocument()
    act(() => {
      vi.advanceTimersByTime(LIVE_UPDATES_RETRY_DELAYS_MS.at(-1)!)
    })
    expect(sources.instances).toHaveLength(1)

    act(() => sources.latest().open())
    expect(screen.getByText('status: open')).toBeInTheDocument()
  })

  it('opens a new stream after a refusal, waiting longer after each failure in a row', () => {
    vi.useFakeTimers()
    const sources = stubEventSource()
    renderProvider()

    act(() => sources.latest().refuse())
    expect(screen.getByText('status: closed')).toBeInTheDocument()
    expect(sources.latest().readyState).toBe(EventSource.CLOSED)

    act(() => {
      vi.advanceTimersByTime(liveUpdatesRetryDelayMs(0) - 1)
    })
    expect(sources.instances).toHaveLength(1)
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(sources.instances).toHaveLength(2)

    act(() => sources.latest().refuse())
    act(() => {
      vi.advanceTimersByTime(liveUpdatesRetryDelayMs(0))
    })
    expect(sources.instances).toHaveLength(2)
    act(() => {
      vi.advanceTimersByTime(liveUpdatesRetryDelayMs(1) - liveUpdatesRetryDelayMs(0))
    })
    expect(sources.instances).toHaveLength(3)

    // An open stream resets the count: the next refusal waits the first delay again.
    act(() => sources.latest().open())
    act(() => sources.latest().refuse())
    act(() => {
      vi.advanceTimersByTime(liveUpdatesRetryDelayMs(0))
    })
    expect(sources.instances).toHaveLength(4)
  })

  it('keeps the longest delay once the delays run out', () => {
    expect(LIVE_UPDATES_RETRY_DELAYS_MS.map((_, index) => liveUpdatesRetryDelayMs(index))).toEqual(
      LIVE_UPDATES_RETRY_DELAYS_MS,
    )
    expect(liveUpdatesRetryDelayMs(LIVE_UPDATES_RETRY_DELAYS_MS.length + 5)).toBe(300_000)
  })

  it('closes the stream while the page is hidden, and opens a new one when it is visible again', () => {
    vi.useFakeTimers()
    const sources = stubEventSource()
    renderProvider()
    act(() => sources.latest().refuse())

    act(() => setVisibility('hidden'))
    expect(screen.getByText('status: closed')).toBeInTheDocument()
    // No attempt while hidden, not even the retry that was waiting.
    act(() => {
      vi.advanceTimersByTime(LIVE_UPDATES_RETRY_DELAYS_MS.at(-1)!)
    })
    expect(sources.instances).toHaveLength(1)

    act(() => setVisibility('visible'))
    expect(sources.instances).toHaveLength(2)
    act(() => sources.latest().open())

    act(() => setVisibility('hidden'))
    expect(sources.latest().readyState).toBe(EventSource.CLOSED)
  })

  it('does not open a stream while the page is hidden', () => {
    const sources = stubEventSource()
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })

    renderProvider()

    expect(sources.instances).toHaveLength(0)
    expect(screen.getByText('status: closed')).toBeInTheDocument()
  })

  it('closes the stream when the shell unmounts', () => {
    const sources = stubEventSource()
    const { unmount } = renderProvider()
    act(() => sources.latest().open())

    unmount()

    expect(sources.latest().readyState).toBe(EventSource.CLOSED)
  })
})
