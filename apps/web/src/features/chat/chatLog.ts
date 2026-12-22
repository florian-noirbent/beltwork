import type { ChatMessage } from '@beltwork/contracts'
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

/** The messages of the world chat that the browser holds, and how to load more of them. */
export type ChatLog = {
  /**
   * Loads what was posted after the newest message held, or the newest page the first time. When
   * more than one page was posted meanwhile (the tab was hidden for long), the log starts over from
   * the newest page, so it never has a gap.
   */
  loadNew: () => Promise<ChatLogSnapshot>
  /** Loads the page before the oldest message held. */
  loadOlder: () => Promise<ChatLogSnapshot>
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

  async function loadNew(): Promise<ChatLogSnapshot> {
    const newestId = held?.messages.at(-1)?.id
    if (newestId !== undefined) {
      const page = await fetchChatMessages({ after: newestId })
      if (!page.has_more && held !== null) {
        held = { ...held, messages: mergeMessages(held.messages, page.messages) }
        return held
      }
    }

    const newest = await fetchChatMessages(null)
    held = {
      messages: newest.messages,
      hasOlder: newest.has_more,
      firstLoadedId: held?.firstLoadedId ?? newest.messages.at(-1)?.id ?? 0,
    }
    return held
  }

  async function loadOlder(): Promise<ChatLogSnapshot> {
    const oldestId = held?.messages[0]?.id
    if (held === null || oldestId === undefined) {
      return loadNew()
    }
    const page = await fetchChatMessages({ before: oldestId })
    // The log may have started over from a newer page meanwhile: this page would leave a gap.
    if (held.messages[0]?.id === oldestId) {
      held = {
        ...held,
        messages: mergeMessages(page.messages, held.messages),
        hasOlder: page.has_more,
      }
    }
    return held
  }

  return { loadNew, loadOlder }
}
