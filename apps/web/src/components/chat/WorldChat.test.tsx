import {
  apiRoutes,
  chatMessageSchema,
  type ChatMessage,
  type ChatMessagesResponse,
} from '@beltwork/contracts'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LiveUpdatesProvider } from '../../features/liveUpdates/LiveUpdatesProvider'
import { expectNoAxeViolations } from '../../test/axe'
import {
  fixtureBuilder,
  requestErrorResponse,
  routeResponse,
} from '../../test/fixtures/apiResponses'
import { stubEventSource } from '../../test/fixtures/eventSource'
import { WorldChat } from './WorldChat'

const { listMessages, postMessage } = apiRoutes.chat

const buildChatMessage = fixtureBuilder(chatMessageSchema, {
  id: 1,
  author_name: 'Calm Prospector 0421',
  body: 'Anyone selling water?',
  sent_at: '2026-03-11T18:00:00.000Z',
  is_own: false,
})

let stored: ChatMessage[] = []
/** Answers the next post instead of storing it. */
let refusal: (() => Response) | null = null
const PAGE_SIZE = 50

function listPage(params: URLSearchParams): ChatMessagesResponse {
  const after = Number(params.get('after') ?? 0)
  const before = Number(params.get('before') ?? Number.MAX_SAFE_INTEGER)
  const matching = stored.filter(({ id }) => id > after && id < before)
  const page = after > 0 ? matching.slice(0, PAGE_SIZE) : matching.slice(-PAGE_SIZE)
  return { messages: page, has_more: matching.length > page.length }
}

function stubApi() {
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string, init?: RequestInit) => {
      const url = new URL(input, 'http://localhost')
      if (url.pathname !== listMessages.path) {
        return Promise.resolve(requestErrorResponse(404, { error: 'not_found' }))
      }
      if (init?.method !== 'POST') {
        return Promise.resolve(routeResponse(listMessages, 200, listPage(url.searchParams)))
      }
      if (refusal !== null) {
        return Promise.resolve(refusal())
      }
      const { body } = JSON.parse(String(init.body)) as { body: string }
      const message = buildChatMessage({
        id: (stored.at(-1)?.id ?? 0) + 1,
        author_name: 'Me',
        body,
        is_own: true,
      })
      const previousId = stored.at(-1)?.id ?? null
      stored.push(message)
      return Promise.resolve(routeResponse(postMessage, 200, { message, previous_id: previousId }))
    }),
  )
}

/** With an open live update stream. */
async function renderChat() {
  const sources = stubEventSource()
  const view = render(
    <MemoryRouter>
      <LiveUpdatesProvider>
        <WorldChat />
      </LiveUpdatesProvider>
    </MemoryRouter>,
  )
  await act(async () => sources.latest().open())
  return {
    ...view,
    /** The stream brings the message unless it is `missed`. */
    receive: async (fields: Partial<ChatMessage>, { missed = false } = {}) => {
      const previousId = stored.at(-1)?.id ?? null
      const message = buildChatMessage({ id: (previousId ?? 0) + 1, ...fields })
      stored.push(message)
      if (!missed) {
        await act(async () => sources.latest().emit('chat', { message, previous_id: previousId }))
      }
    },
  }
}

/** The body of a refusal that comes with a ban from posting. */
const banned = (error: 'chat_message_refused' | 'chat_banned', seconds: number) => ({
  error,
  details: [{ message: 'banned', retry_after_seconds: seconds }],
})

const bar = () => screen.getByRole('button', { name: /^World chat/ })
const field = () => screen.getByRole('textbox', { name: 'Message to all players' })
const log = () => screen.getByRole('log', { name: 'Messages' })

function sendDraft(text: string) {
  fireEvent.change(field(), { target: { value: text } })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
}

describe('WorldChat', () => {
  beforeEach(() => {
    stored = [buildChatMessage()]
    refusal = null
    stubApi()
  })

  it('shows the last message in the bar, and counts the ones that arrive while it is closed', async () => {
    const { receive } = await renderChat()

    expect(await screen.findByText('Calm Prospector 0421: Anyone selling water?')).toBeVisible()
    expect(bar()).toHaveAccessibleName('World chat')

    await receive({ author_name: 'Bold Miner 7', body: 'Ceres is out of ice' })
    await receive({ author_name: 'Bold Miner 7', body: 'Try Vesta' })

    expect(await screen.findByText('Bold Miner 7: Try Vesta')).toBeVisible()
    await waitFor(() => expect(bar()).toHaveAccessibleName('World chat, 2 unread'))

    fireEvent.click(bar())
    expect(bar()).toHaveAccessibleName('World chat')
    expect(within(log()).getAllByRole('listitem')).toHaveLength(3)

    // What arrived while the panel was open is read once it closes.
    await receive({ body: 'Thanks' })
    expect(await within(log()).findByText('Thanks')).toBeVisible()
    fireEvent.click(bar())
    expect(bar()).toHaveAccessibleName('World chat')
  })

  it('shows the messages of the stream and the sent ones without loading the chat again', async () => {
    const { receive } = await renderChat()
    fireEvent.click(bar())
    await within(log()).findByText('Anyone selling water?')
    vi.mocked(fetch).mockClear()

    await receive({ body: 'Ceres is out of ice' })
    expect(within(log()).getByText('Ceres is out of ice')).toBeVisible()
    sendDraft('Try Vesta')
    expect(await within(log()).findByText('Try Vesta')).toBeVisible()
    await receive({ body: 'Thanks' })
    expect(within(log()).getByText('Thanks')).toBeVisible()

    expect(vi.mocked(fetch).mock.calls.map(([, init]) => init?.method)).toEqual(['POST'])
  })

  it('loads the chat when the stream shows that a message was missed', async () => {
    const { receive } = await renderChat()
    fireEvent.click(bar())
    await within(log()).findByText('Anyone selling water?')

    await receive({ body: 'Ceres is out of ice' }, { missed: true })
    await receive({ body: 'Try Vesta' })

    expect(await within(log()).findByText('Ceres is out of ice')).toBeVisible()
    expect(within(log()).getAllByRole('listitem')).toHaveLength(3)
  })

  it('opens a labelled panel with the focus in the field, and gives it back on Escape', async () => {
    const { container } = await renderChat()
    fireEvent.click(bar())

    expect(screen.getByRole('region', { name: 'World chat' })).toBeVisible()
    expect(field()).toHaveFocus()
    await within(log()).findByText('Anyone selling water?')
    await expectNoAxeViolations(container)

    fireEvent.keyDown(field(), { key: 'Escape' })
    expect(screen.queryByRole('log')).not.toBeInTheDocument()
    expect(bar()).toHaveFocus()
  })

  it('sends a message, shows it and empties the field', async () => {
    await renderChat()
    fireEvent.click(bar())
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()

    sendDraft('I have 40 to spare')

    expect(await within(log()).findByText('I have 40 to spare')).toBeVisible()
    await waitFor(() => expect(field()).toHaveValue(''))
  })

  it.each([
    {
      answer: () => routeResponse(postMessage, 429, { error: 'chat_too_fast' }),
      reason: /too fast/,
      isRefused: false,
    },
    {
      answer: () => routeResponse(postMessage, 409, banned('chat_message_refused', 60)),
      reason: /an automated check found that it does not follow the chat rules/,
      isRefused: true,
    },
    {
      answer: () => routeResponse(postMessage, 503, { error: 'chat_check_unavailable' }),
      reason: /cannot be checked right now/,
      isRefused: false,
    },
  ])(
    'keeps the draft and says why when the API refuses it: $reason',
    async ({ answer, reason, isRefused }) => {
      refusal = answer
      await renderChat()
      fireEvent.click(bar())

      sendDraft('spam')

      expect(await screen.findByRole('alert')).toHaveTextContent(reason)
      expect(field()).toHaveValue('spam')
      expect(
        screen.queryAllByRole('link', { name: 'Think this is a mistake? Tell us' }),
      ).toHaveLength(isRefused ? 1 : 0)
    },
  )

  it('counts down a ban, and lets the player send again when it ends', async () => {
    refusal = () => routeResponse(postMessage, 409, banned('chat_banned', 90))
    await renderChat()
    fireEvent.click(bar())
    await within(log()).findByText('Anyone selling water?')
    vi.useFakeTimers()
    try {
      sendDraft('hello')
      await act(async () => vi.advanceTimersByTimeAsync(0))
      // The countdown catches up with the clock on the next task.
      await act(async () => vi.advanceTimersByTimeAsync(1))
      expect(screen.getByRole('alert')).toHaveTextContent(
        /an earlier one did not follow the chat rules/,
      )
      expect(screen.getByRole('link', { name: /think this is a mistake/i })).toHaveAttribute(
        'href',
        '/contact?topic=report',
      )
      expect(screen.getByText('You can write again in 1 min 30 s.')).toBeVisible()
      expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()

      await act(async () => vi.advanceTimersByTimeAsync(89_000))
      expect(screen.getByText('You can write again in 1 s.')).toBeVisible()

      await act(async () => vi.advanceTimersByTimeAsync(1000))
      expect(screen.queryByText(/You can write again/)).not.toBeInTheDocument()
      expect(field()).toHaveValue('hello')
      expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('shows a message as text, never as markup', async () => {
    stored = [buildChatMessage({ body: '<img src=x onerror=alert(1)>' })]
    await renderChat()
    fireEvent.click(bar())

    expect(await within(log()).findByText('<img src=x onerror=alert(1)>')).toBeVisible()
    expect(log().querySelector('img')).toBeNull()
  })

  it('loads older messages on demand', async () => {
    stored = Array.from({ length: PAGE_SIZE + 2 }, (_, index) =>
      buildChatMessage({ id: index + 1, body: `message ${index + 1}` }),
    )
    await renderChat()
    fireEvent.click(bar())
    await within(log()).findByText('message 3')
    expect(within(log()).queryByText('message 1')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Show older messages' }))

    expect(await within(log()).findByText('message 1')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Show older messages' })).not.toBeInTheDocument()
  })

  it('offers a retry when the chat cannot be loaded', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(requestErrorResponse(500, { error: 'internal_error' }))),
    )
    await renderChat()
    fireEvent.click(bar())
    expect(await screen.findByText('The chat could not be loaded.')).toBeVisible()

    stubApi()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await within(log()).findByText('Anyone selling water?')).toBeVisible()
  })
})
