import type { BlockedPlayer, ChatMessage, PostedChatMessage } from '@beltwork/contracts'
import { fetchChatMessages } from './api'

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
   * Loads the newest page, which takes the place of the messages held from there on: they may have
   * been removed. Older ones stay, unless more than one page was posted meanwhile: then the log
   * starts over from the newest page, so it never has a gap.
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

/** Loads may overlap: the answer of one sent before another that was already used is dropped. */
export function createChatLog(): ChatLog {
  let held: ChatLogSnapshot | null = null
  const listeners = new Set<() => void>()
  /** Counts the blocks and unblocks, so that a load sent before one does not undo it. */
  let blockRevision = 0
  let sentLoads = 0
  /** The number of the last load whose answer the log holds. */
  let heldLoad = 0
  /** The number of the last reload. Until its answer, or a later one, is held, no older message is kept. */
  let lastReload = 0
  /** Counts the calls of `reload`, so that an older page read before one does not bring back a removed message. */
  let reloads = 0

  function hold(next: ChatLogSnapshot): void {
    held = next
    for (const listener of listeners) {
      listener()
    }
  }

  async function loadNewest(): Promise<void> {
    sentLoads += 1
    const load = sentLoads
    const revision = blockRevision
    const newestIdBefore = held?.messages.at(-1)?.id ?? 0
    const page = await fetchChatMessages(null)
    if (load < heldLoad) {
      return
    }
    const isReloaded = heldLoad >= lastReload
    heldLoad = load

    const messages = held?.messages ?? []
    const firstId = page.messages[0]?.id ?? 0
    const lastId = page.messages.at(-1)?.id ?? 0
    const connects = page.has_more && (messages.at(-1)?.id ?? 0) >= firstId
    const older = isReloaded && connects ? messages.filter(({ id }) => id < firstId) : []
    const receivedMeanwhile = messages.filter(({ id }) => id > Math.max(lastId, newestIdBefore))
    hold({
      messages: [...older, ...page.messages, ...receivedMeanwhile],
      hasOlder: older.length > 0 ? (held?.hasOlder ?? false) : page.has_more,
      firstLoadedId: held?.firstLoadedId ?? lastId,
      blockedPlayers:
        held === null || revision === blockRevision ? page.blocked_players : held.blockedPlayers,
    })
  }

  async function loadOlder(): Promise<void> {
    const oldestId = held?.messages[0]?.id
    if (held === null || oldestId === undefined) {
      return loadNewest()
    }
    const reloadsBefore = reloads
    const page = await fetchChatMessages({ before: oldestId })
    // The log may have started over from a newer page meanwhile: this page would leave a gap.
    if (held.messages[0]?.id === oldestId && reloads === reloadsBefore) {
      hold({
        ...held,
        messages: [...page.messages, ...held.messages],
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

  function reload(): Promise<void> {
    reloads += 1
    lastReload = sentLoads + 1
    return loadNewest()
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
    loadNew: loadNewest,
    loadOlder,
    receive,
    reload,
    setBlockedPlayers,
  }
}
