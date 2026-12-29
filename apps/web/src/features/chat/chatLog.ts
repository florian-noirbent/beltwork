import type {
  BlockedPlayer,
  ChatMessage,
  ChatMessagesResponse,
  PostedChatMessage,
} from '@beltwork/contracts'
import { fetchChatMessages, type ChatPagePosition } from './api'

type ChatLogSnapshot = {
  /** Oldest first, those of blocked players included. */
  messages: readonly ChatMessage[]
  /** Whether the API has messages older than the first one. */
  hasOlder: boolean
  /** The newest message when the log first loaded, 0 for an empty chat: later ones are news. */
  firstLoadedId: number
  /** Of the last answer that listed them, the last one blocked first. */
  blockedPlayers: readonly BlockedPlayer[]
}

export type ChatLog = {
  /** `null` until the first load answered. A change replaces the object. */
  getSnapshot: () => ChatLogSnapshot | null
  /** Returns the end of the subscription. */
  subscribe: (listener: () => void) => () => void
  /**
   * Loads what was posted after the newest message held, or the newest page the first time. When
   * more than one page was posted meanwhile, the log starts over from the newest page, so it never
   * has a gap.
   */
  loadNew: () => Promise<void>
  loadOlder: () => Promise<void>
  /** Adds a message that was just posted, without a request. */
  receive: (posted: PostedChatMessage) => boolean
  /** Starts over from the newest page, since messages it holds may be gone. */
  reload: () => Promise<void>
  /** The answer of a block or an unblock. */
  setBlockedPlayers: (blockedPlayers: readonly BlockedPlayer[]) => void
}

/** Without duplicates, in the order of their ids. */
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
 * Loads may overlap: each answer is merged into what the log holds when it arrives, so their order
 * does not matter.
 */
export function createChatLog(): ChatLog {
  let held: ChatLogSnapshot | null = null
  const listeners = new Set<() => void>()
  /** Counts the blocks and unblocks, so that a load sent before one does not undo it. */
  let blockRevision = 0

  function hold(next: ChatLogSnapshot): void {
    held = next
    for (const listener of listeners) {
      listener()
    }
  }

  const heldBlockedPlayers = () => held?.blockedPlayers ?? []

  /** The blocked players to hold with the answer. */
  async function load(
    position: ChatPagePosition,
  ): Promise<ChatMessagesResponse & { blockedPlayers: readonly BlockedPlayer[] }> {
    const revision = blockRevision
    const page = await fetchChatMessages(position)
    const isCurrent = revision === blockRevision || held === null
    return { ...page, blockedPlayers: isCurrent ? page.blocked_players : heldBlockedPlayers() }
  }

  async function loadNewest(): Promise<void> {
    const { messages, has_more: hasOlder, blockedPlayers } = await load(null)
    const firstLoadedId = held?.firstLoadedId ?? messages.at(-1)?.id ?? 0
    hold({ messages, hasOlder, firstLoadedId, blockedPlayers })
  }

  async function loadNew(): Promise<void> {
    const newestId = held?.messages.at(-1)?.id
    if (newestId !== undefined) {
      const { messages, has_more: hasMore, blockedPlayers } = await load({ after: newestId })
      if (!hasMore && held !== null) {
        hold({ ...held, messages: mergeMessages(held.messages, messages), blockedPlayers })
        return
      }
    }
    await loadNewest()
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

  async function reload(): Promise<void> {
    await loadNewest()
    // A message received while the page was on its way is not in it.
    await loadNew()
  }

  function setBlockedPlayers(blockedPlayers: readonly BlockedPlayer[]): void {
    blockRevision += 1
    if (held !== null) {
      hold({ ...held, blockedPlayers })
    }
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
    reload,
    setBlockedPlayers,
  }
}
