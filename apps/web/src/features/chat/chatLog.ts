import type { ChatMessage, PostedChatMessage } from '@beltwork/contracts'
import { fetchChatMessages } from './api'

/** The part of the world chat that the browser holds: a run of messages without a gap. */
export type ChatLogSnapshot = {
  /** Oldest first. */
  messages: readonly ChatMessage[]
  /** Whether the API has messages older than the first one. */
  hasOlder: boolean
  /** The newest message when the log first loaded, 0 for an empty chat: later ones are news. */
  firstLoadedId: number
}

/** The messages of the world chat that the browser holds, and how it gets more of them. */
export type ChatLog = {
  /** What the log holds, `null` until the first load answered. A change replaces the object. */
  getSnapshot: () => ChatLogSnapshot | null
  /** Calls `listener` after each change of the snapshot. Returns the end of the subscription. */
  subscribe: (listener: () => void) => () => void
  /**
   * Loads what was posted after the newest message held, or the newest page the first time. When
   * more than one page was posted meanwhile (the tab was hidden for long), the log starts over from
   * the newest page, so it never has a gap.
   */
  loadNew: () => Promise<void>
  /** Loads the page before the oldest message held. */
  loadOlder: () => Promise<void>
  /**
   * Adds a message that was just posted, without a request.
   *
   * @returns `false` when the log does not hold the message before it, so adding it would leave a
   *   gap: the caller loads the new messages instead.
   */
  receive: (posted: PostedChatMessage) => boolean
}

/**
 * Joins two lists of messages into one without duplicates, in the order of their ids.
 *
 * @param held The messages held.
 * @param loaded The messages of an answer, which may overlap with them.
 * @returns The merged list, oldest first.
 */
function mergeMessages(
  held: readonly ChatMessage[],
  loaded: readonly ChatMessage[],
): readonly ChatMessage[] {
  if (loaded.length === 0) {
    return held
  }
  const byId = new Map([...held, ...loaded].map((message) => [message.id, message]))
  return [...byId.values()].sort((a, b) => a.id - b.id)
}

/**
 * Creates an empty log. Loads may overlap: each answer is merged into what the log holds when it
 * arrives, so their order does not matter.
 *
 * @returns The log.
 */
export function createChatLog(): ChatLog {
  let held: ChatLogSnapshot | null = null
  const listeners = new Set<() => void>()

  function hold(next: ChatLogSnapshot): void {
    held = next
    for (const listener of listeners) {
      listener()
    }
  }

  async function loadNew(): Promise<void> {
    const newestId = held?.messages.at(-1)?.id
    if (newestId !== undefined) {
      const page = await fetchChatMessages({ after: newestId })
      if (!page.has_more && held !== null) {
        if (page.messages.length > 0) {
          hold({ ...held, messages: mergeMessages(held.messages, page.messages) })
        }
        return
      }
    }

    const newest = await fetchChatMessages(null)
    hold({
      messages: newest.messages,
      hasOlder: newest.has_more,
      firstLoadedId: held?.firstLoadedId ?? newest.messages.at(-1)?.id ?? 0,
    })
  }

  async function loadOlder(): Promise<void> {
    const oldestId = held?.messages[0]?.id
    if (held === null || oldestId === undefined) {
      return loadNew()
    }
    const page = await fetchChatMessages({ before: oldestId })
    // The log may have started over from a newer page meanwhile: this page would leave a gap.
    if (held.messages[0]?.id === oldestId) {
      hold({
        ...held,
        messages: mergeMessages(page.messages, held.messages),
        hasOlder: page.has_more,
      })
    }
  }

  function receive({ message, previous_id: previousId }: PostedChatMessage): boolean {
    if (held === null) {
      return false
    }
    const newestId = held.messages.at(-1)?.id ?? null
    if (newestId !== null && message.id <= newestId) {
      // A load, the answer of the post or the stream already brought it.
      return true
    }
    if (previousId !== newestId) {
      return false
    }
    hold({ ...held, messages: [...held.messages, message] })
    return true
  }

  return {
    getSnapshot: () => held,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    loadNew,
    loadOlder,
    receive,
  }
}
