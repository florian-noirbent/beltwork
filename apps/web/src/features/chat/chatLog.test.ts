import type { BlockedPlayer, ChatMessage, ChatMessagesResponse } from '@beltwork/contracts'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchChatMessages, type ChatPagePosition } from './api'
import { createChatLog, type ChatLog } from './chatLog'

vi.mock('./api', () => ({ fetchChatMessages: vi.fn() }))

const PAGE_SIZE = 3
let stored: number[] = []
let blocked: BlockedPlayer[] = []

function message(id: number): ChatMessage {
  return {
    id,
    author_id: null,
    author_name: 'Pilot',
    body: `message ${id}`,
    sent_at: '2026-03-11T18:00:00.000Z',
    is_own: false,
  }
}

/** With pages of `PAGE_SIZE`. */
function answer(position: ChatPagePosition): Promise<ChatMessagesResponse> {
  const isForward = position !== null && 'after' in position
  const matching = stored.filter((id) =>
    position === null ? true : 'after' in position ? id > position.after : id < position.before,
  )
  const page = isForward ? matching.slice(0, PAGE_SIZE) : matching.slice(-PAGE_SIZE)
  return Promise.resolve({
    messages: page.map(message),
    has_more: matching.length > page.length,
    blocked_players: blocked,
  })
}

const idsOf = (log: ChatLog) => log.getSnapshot()?.messages.map(({ id }) => id)

describe('createChatLog', () => {
  beforeEach(() => {
    stored = [1, 2, 3, 4, 5]
    blocked = []
    vi.mocked(fetchChatMessages).mockReset().mockImplementation(answer)
  })

  it('loads the newest page, and later adds what was posted since', async () => {
    const log = createChatLog()

    await log.loadNew()
    expect(idsOf(log)).toEqual([3, 4, 5])
    expect(log.getSnapshot()).toMatchObject({ hasOlder: true, firstLoadedId: 5 })

    stored.push(6)
    await log.loadNew()
    expect(idsOf(log)).toEqual([3, 4, 5, 6])
    expect(log.getSnapshot()).toMatchObject({ hasOlder: true, firstLoadedId: 5 })
  })

  it('counts every message as new after an empty chat', async () => {
    stored = []
    const log = createChatLog()
    await log.loadNew()
    expect(log.getSnapshot()).toEqual({
      messages: [],
      hasOlder: false,
      firstLoadedId: 0,
      blockedPlayers: [],
    })

    stored = [1]
    await log.loadNew()
    expect(log.getSnapshot()).toMatchObject({ firstLoadedId: 0, messages: [{ id: 1 }] })
  })

  it('puts older pages before the ones it holds', async () => {
    const log = createChatLog()
    await log.loadNew()

    await log.loadOlder()

    expect(idsOf(log)).toEqual([1, 2, 3, 4, 5])
    expect(log.getSnapshot()?.hasOlder).toBe(false)
  })

  it('starts over from the newest page when more than a page was posted meanwhile', async () => {
    const log = createChatLog()
    await log.loadNew()
    stored.push(6, 7, 8, 9)

    await log.loadNew()

    expect(idsOf(log)).toEqual([7, 8, 9])
    expect(log.getSnapshot()).toMatchObject({ hasOlder: true, firstLoadedId: 5 })
  })

  it('holds each message once when two loads overlap', async () => {
    const log = createChatLog()
    await log.loadNew()
    stored.push(6)

    await Promise.all([log.loadNew(), log.loadNew()])

    expect(idsOf(log)).toEqual([3, 4, 5, 6])
  })

  it('adds a posted message without a request, once, and tells its subscribers', async () => {
    const log = createChatLog()
    await log.loadNew()
    vi.mocked(fetchChatMessages).mockClear()
    const listener = vi.fn()
    const unsubscribe = log.subscribe(listener)

    expect(log.receive({ message: message(6), previous_id: 5 })).toBe(true)
    // The answer of the post and the stream both bring it.
    expect(log.receive({ message: message(6), previous_id: 5 })).toBe(true)
    expect(idsOf(log)).toEqual([3, 4, 5, 6])
    expect(log.getSnapshot()?.firstLoadedId).toBe(5)
    expect(listener).toHaveBeenCalledTimes(1)

    unsubscribe()
    // The ids may skip numbers: a post that failed used one up.
    expect(log.receive({ message: message(9), previous_id: 6 })).toBe(true)
    expect(idsOf(log)).toEqual([3, 4, 5, 6, 9])
    expect(listener).toHaveBeenCalledTimes(1)
    expect(fetchChatMessages).not.toHaveBeenCalled()
  })

  it('adds the first message of an empty chat', async () => {
    stored = []
    const log = createChatLog()
    await log.loadNew()

    expect(log.receive({ message: message(1), previous_id: null })).toBe(true)
    expect(idsOf(log)).toEqual([1])
  })

  it('refuses a posted message before the first load, or after one it missed', async () => {
    const log = createChatLog()
    expect(log.receive({ message: message(6), previous_id: 5 })).toBe(false)
    await log.loadNew()

    expect(log.receive({ message: message(7), previous_id: 6 })).toBe(false)
    expect(idsOf(log)).toEqual([3, 4, 5])
  })

  it('keeps a message received while a load is on its way', async () => {
    const log = createChatLog()
    await log.loadNew()

    const loading = log.loadNew()
    log.receive({ message: message(6), previous_id: 5 })
    await loading

    expect(idsOf(log)).toEqual([3, 4, 5, 6])
  })

  it('drops the removed messages when it reloads, and keeps one received meanwhile', async () => {
    const log = createChatLog()
    await log.loadNew()
    stored = [1, 2, 4]
    const reloading = log.reload()
    log.receive({ message: message(6), previous_id: 5 })
    stored.push(6)
    await reloading
    expect(idsOf(log)).toEqual([1, 2, 4, 6])
    expect(log.getSnapshot()?.firstLoadedId).toBe(5)
  })

  it('drops a message whose removal it missed, and keeps the older pages', async () => {
    stored = [1, 2, 3, 4, 5, 6]
    const log = createChatLog()
    await log.loadNew()
    await log.loadOlder()
    stored = [1, 2, 3, 4, 6, 7]
    await log.loadNew()
    expect(idsOf(log)).toEqual([1, 2, 3, 4, 6, 7])
    expect(log.getSnapshot()?.hasOlder).toBe(false)

    stored = []
    await log.loadNew()
    expect(idsOf(log)).toEqual([])
  })

  it('does not bring a removed message back from an answer read before the removal', async () => {
    const log = createChatLog()
    await log.loadNew()
    let release = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    vi.mocked(fetchChatMessages).mockImplementation(async (position) => {
      const page = await answer(position)
      await gate
      return page
    })
    const late = [log.loadNew(), log.loadOlder()]
    vi.mocked(fetchChatMessages).mockImplementation(answer)
    stored = [2, 3, 4]
    await log.reload()

    release()
    await Promise.all(late)
    expect(idsOf(log)).toEqual([2, 3, 4])
  })

  it('starts over at the next load when a reload failed or was overtaken', async () => {
    stored = [1, 2, 3, 4, 5, 6]
    for (const isOvertaken of [false, true]) {
      const log = createChatLog()
      await log.loadNew()
      await log.loadOlder()
      let release = () => {}
      vi.mocked(fetchChatMessages).mockImplementationOnce(async (position) => {
        if (!isOvertaken) {
          throw new Error('offline')
        }
        const page = await answer(position)
        await new Promise<void>((resolve) => {
          release = resolve
        })
        return page
      })
      const reloading = log.reload().catch(() => undefined)
      await log.loadNew()
      release()
      await reloading
      expect(idsOf(log)).toEqual([4, 5, 6])
    }
  })

  it('takes the blocked players of each load, unless they changed while it was on its way', async () => {
    const ada = { player_id: 'ada', display_name: 'Ada' }
    const bob = { player_id: 'bob', display_name: 'Bob' }
    blocked = [ada]
    const log = createChatLog()
    await log.loadNew()
    expect(log.getSnapshot()?.blockedPlayers).toEqual([ada])

    const loading = log.loadNew()
    log.setBlockedPlayers([bob, ada])
    await loading
    expect(log.getSnapshot()?.blockedPlayers).toEqual([bob, ada])

    blocked = [bob]
    await log.loadNew()
    expect(log.getSnapshot()?.blockedPlayers).toEqual([bob])
  })
})
