import type { ChatMessage, ChatMessagesResponse } from '@beltwork/contracts'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchChatMessages, type ChatPagePosition } from './api'
import { createChatLog } from './chatLog'

vi.mock('./api', () => ({ fetchChatMessages: vi.fn() }))

const PAGE_SIZE = 3
/** The ids of the messages the API holds. */
let stored: number[] = []

function message(id: number): ChatMessage {
  return {
    id,
    author_name: 'Pilot',
    body: `message ${id}`,
    sent_at: '2026-03-11T18:00:00.000Z',
    is_own: false,
  }
}

/** Answers like the API, with pages of `PAGE_SIZE`. */
function answer(position: ChatPagePosition): Promise<ChatMessagesResponse> {
  const isForward = position !== null && 'after' in position
  const matching = stored.filter((id) =>
    position === null ? true : 'after' in position ? id > position.after : id < position.before,
  )
  const page = isForward ? matching.slice(0, PAGE_SIZE) : matching.slice(-PAGE_SIZE)
  return Promise.resolve({
    messages: page.map(message),
    has_more: matching.length > page.length,
  })
}

const idsOf = ({ messages }: { messages: readonly ChatMessage[] }) => messages.map(({ id }) => id)

describe('createChatLog', () => {
  beforeEach(() => {
    stored = [1, 2, 3, 4, 5]
    vi.mocked(fetchChatMessages).mockReset().mockImplementation(answer)
  })

  it('loads the newest page, then only what was posted since', async () => {
    const log = createChatLog()

    const first = await log.loadNew()
    expect(idsOf(first)).toEqual([3, 4, 5])
    expect(first).toMatchObject({ hasOlder: true, firstLoadedId: 5 })

    stored.push(6)
    const second = await log.loadNew()
    expect(idsOf(second)).toEqual([3, 4, 5, 6])
    expect(second).toMatchObject({ hasOlder: true, firstLoadedId: 5 })
    expect(fetchChatMessages).toHaveBeenLastCalledWith({ after: 5 })
  })

  it('counts every message as new after an empty chat', async () => {
    stored = []
    const log = createChatLog()
    expect(await log.loadNew()).toEqual({ messages: [], hasOlder: false, firstLoadedId: 0 })

    stored = [1]
    expect(await log.loadNew()).toMatchObject({ firstLoadedId: 0, messages: [{ id: 1 }] })
  })

  it('puts older pages before the ones it holds', async () => {
    const log = createChatLog()
    await log.loadNew()

    const older = await log.loadOlder()

    expect(idsOf(older)).toEqual([1, 2, 3, 4, 5])
    expect(older.hasOlder).toBe(false)
  })

  it('starts over from the newest page when more than a page was posted meanwhile', async () => {
    const log = createChatLog()
    await log.loadNew()
    stored.push(6, 7, 8, 9)

    const restarted = await log.loadNew()

    expect(idsOf(restarted)).toEqual([7, 8, 9])
    expect(restarted).toMatchObject({ hasOlder: true, firstLoadedId: 5 })
  })

  it('holds each message once when two loads overlap', async () => {
    const log = createChatLog()
    await log.loadNew()
    stored.push(6)

    const snapshots = await Promise.all([log.loadNew(), log.loadNew()])

    expect(snapshots.map(idsOf)).toEqual([
      [3, 4, 5, 6],
      [3, 4, 5, 6],
    ])
  })
})
