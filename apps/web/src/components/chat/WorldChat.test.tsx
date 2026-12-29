import {
  apiRoutes,
  chatMessageSchema,
  type BlockedPlayer,
  type ChatMessage,
  type ChatMessagesResponse,
} from '@beltwork/contracts'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { WorldChatProvider } from '../../features/chat/WorldChatProvider'
import { LiveUpdatesProvider } from '../../features/liveUpdates/LiveUpdatesProvider'
import { expectNoAxeViolations } from '../../test/axe'
import {
  fixtureBuilder,
  fixtureId,
  requestErrorResponse,
  routeResponse,
} from '../../test/fixtures/apiResponses'
import { stubEventSource } from '../../test/fixtures/eventSource'
import { BlockedPlayers } from '../account/BlockedPlayers'
import { WorldChat } from './WorldChat'

const { listMessages, postMessage, reportMessage, blockPlayer } = apiRoutes.chat

const AUTHOR_ID = fixtureId(1)
const OTHER_ID = fixtureId(2)

const buildChatMessage = fixtureBuilder(chatMessageSchema, {
  id: 1,
  author_id: AUTHOR_ID,
  author_name: 'Calm Prospector 0421',
  body: 'Anyone selling water?',
  sent_at: '2026-03-11T18:00:00.000Z',
  is_own: false,
})

let stored: ChatMessage[] = []
let blocked: BlockedPlayer[] = []
/** Answers the next post instead of storing it. */
let refusal: (() => Response) | null = null
const PAGE_SIZE = 50

function listPage(params: URLSearchParams): ChatMessagesResponse {
  const after = Number(params.get('after') ?? 0)
  const before = Number(params.get('before') ?? Number.MAX_SAFE_INTEGER)
  const matching = stored.filter(({ id }) => id > after && id < before)
  const page = after > 0 ? matching.slice(0, PAGE_SIZE) : matching.slice(-PAGE_SIZE)
  return { messages: page, has_more: matching.length > page.length, blocked_players: blocked }
}

function stubApi() {
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string, init?: RequestInit) => {
      const url = new URL(input, 'http://localhost')
      const [, blockedId] = /^\/v1\/chat\/blocks\/(.+)$/.exec(url.pathname) ?? []
      if (blockedId !== undefined) {
        if (refusal !== null) {
          return Promise.resolve(refusal())
        }
        const name = stored.find(({ author_id }) => author_id === blockedId)?.author_name ?? ''
        blocked = blocked.filter(({ player_id }) => player_id !== blockedId)
        if (init?.method === 'PUT') {
          blocked = [{ player_id: blockedId, display_name: name }, ...blocked]
        }
        return Promise.resolve(routeResponse(blockPlayer, 200, { blocked_players: blocked }))
      }
      if (url.pathname.endsWith('/reports')) {
        return Promise.resolve(
          refusal === null ? routeResponse(reportMessage, 200, { ok: true }) : refusal(),
        )
      }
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
        <WorldChatProvider>
          <WorldChat />
          <BlockedPlayers />
        </WorldChatProvider>
      </LiveUpdatesProvider>
    </MemoryRouter>,
  )
  await act(async () => sources.latest().open())
  return {
    ...view,
    /** The stream brings the message unless it is `missed`. */
    remove: async (id: number) => {
      stored = stored.filter((message) => message.id !== id)
      await act(async () => sources.latest().emit('chat_removed', {}))
    },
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
    blocked = []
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

  const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))
  const openActions = () => press('Report or block Calm Prospector 0421')

  it('reports a message with a reason, and offers no action on an own message', async () => {
    stored.push(buildChatMessage({ id: 2, author_name: 'Me', is_own: true }))
    const { container } = await renderChat()
    fireEvent.click(bar())
    await within(log()).findAllByText('Anyone selling water?')
    expect(within(log()).getAllByRole('button')).toHaveLength(1)

    openActions()
    press('Report message')
    expect(screen.getByRole('group', { name: /^Actions on the message/ })).toHaveFocus()
    await expectNoAxeViolations(container)
    press('Spam or scam')

    expect(await within(log()).findByText('Reported. We will look at it.')).toBeVisible()
    const [url, init] = vi.mocked(fetch).mock.lastCall ?? []
    expect(String(url)).toMatch(/\/v1\/chat\/messages\/1\/reports$/)
    expect(JSON.parse(String(init?.body))).toEqual({ reason: 'spam' })
    expect(screen.getByRole('button', { name: 'Block player' })).toBeEnabled()
  })

  it.each([
    [() => routeResponse(reportMessage, 404, { error: 'chat_message_not_found' }), /already gone/],
    [() => routeResponse(reportMessage, 503, { error: 'email_unavailable' }), /cannot send/],
    [() => routeResponse(reportMessage, 429, { error: 'rate_limited' }), /Wait a few minutes/],
  ])('says why a report was not sent, and lets the player try again', async (answer, reason) => {
    await renderChat()
    fireEvent.click(bar())
    await within(log()).findByText('Anyone selling water?')
    refusal = answer
    openActions()
    press('Report message')
    press('Something else')
    expect(await screen.findByRole('alert')).toHaveTextContent(reason)
    expect(screen.getByRole('button', { name: 'Something else' })).toBeEnabled()
  })

  it('hides the messages of a blocked player in the panel, the bar and the unread count, until undone', async () => {
    stored.unshift(
      buildChatMessage({ author_id: OTHER_ID, author_name: 'Bold Miner 7', body: 'hi' }),
    )
    stored[1] = buildChatMessage({ id: 2 })
    const { receive } = await renderChat()
    fireEvent.click(bar())
    await within(log()).findByText('Anyone selling water?')
    openActions()
    press('Block player')

    await waitFor(() => expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus())
    expect(within(log()).queryByText('Anyone selling water?')).not.toBeInTheDocument()
    expect(within(log()).getByText('hi')).toBeVisible()
    fireEvent.click(bar())
    await receive({ body: 'still here' })
    expect(bar()).toHaveAccessibleName('World chat')
    expect(screen.getByText('Bold Miner 7: hi')).toBeVisible()

    // The account page shares the list.
    press('Unblock Calm Prospector 0421')
    expect(await screen.findByText('Calm Prospector 0421: still here')).toBeVisible()
    fireEvent.click(bar())
    openActionsOfFirst()
    press('Block player')
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    expect(await within(log()).findByText('still here')).toBeVisible()
    fireEvent.keyDown(screen.getByRole('region', { name: 'World chat' }), { key: 'Escape' })
    expect(screen.queryByRole('log')).not.toBeInTheDocument()
  })

  function openActionsOfFirst() {
    const [first] = screen.getAllByRole('button', { name: 'Report or block Calm Prospector 0421' })
    fireEvent.click(first as HTMLElement)
  }

  it('says when a block fails, and keeps the messages', async () => {
    await renderChat()
    fireEvent.click(bar())
    await within(log()).findByText('Anyone selling water?')
    refusal = () => requestErrorResponse(500, { error: 'internal_error' })
    openActions()
    press('Block player')
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not be blocked/)
    expect(within(log()).getByText('Anyone selling water?')).toBeVisible()
  })

  it('takes a removed message off the screen', async () => {
    stored.push(buildChatMessage({ id: 2, body: 'rude' }))
    const { remove } = await renderChat()
    fireEvent.click(bar())
    await within(log()).findByText('rude')
    await remove(2)
    await waitFor(() => expect(within(log()).queryByText('rude')).not.toBeInTheDocument())
    expect(within(log()).getByText('Anyone selling water?')).toBeVisible()
  })

  it.each([
    [null, /^This message was not sent: you cannot write in the chat, because/],
    ['2026-03-20T18:00:00.000Z', /chat until Mar 20, 2026.*because of a report/],
  ])('tells a suspended player why, until when, and where to contest it', async (until, text) => {
    refusal = () =>
      routeResponse(postMessage, 409, {
        error: 'chat_suspended',
        details: [{ message: 'suspended', until }],
      })
    await renderChat()
    fireEvent.click(bar())
    sendDraft('hello')
    expect(await screen.findByRole('alert')).toHaveTextContent(text)
    expect(screen.getByRole('link', { name: /think this is a mistake/i })).toBeVisible()
    expect(field()).toHaveValue('hello')
  })
})
