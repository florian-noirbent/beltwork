import type { ChatMessage, PostedChatMessage } from '@beltwork/contracts'
import { useState, useSyncExternalStore } from 'react'
import { useLiveFeed } from '../../hooks/useLiveFeed'
import { useLiveUpdateEvent } from '../liveUpdates/useLiveUpdates'
import { postChatMessage } from './api'
import { createChatLog } from './chatLog'

/** While the page is visible and the live update stream is not open. */
const CHAT_POLL_MS = 10_000

export type WorldChatFeed = {
  /** `error` when nothing was ever loaded. */
  status: 'loading' | 'ready' | 'error'
  messages: readonly ChatMessage[]
  hasOlder: boolean
  /** The newest message when the chat first loaded. A later one is news. */
  firstLoadedId: number
  refresh: () => void
  /** Rejects when the request fails. */
  loadOlder: () => Promise<void>
  /** Rejects when the API refuses the message. */
  send: (body: string) => Promise<void>
}

/**
 * The `chat` events of the live update stream bring the new messages (ADR-0014). The chat loads
 * when the stream opens, when a message shows that an earlier one was missed, and every
 * `CHAT_POLL_MS` while the stream is not open.
 */
export function useWorldChat(): WorldChatFeed {
  const [log] = useState(createChatLog)
  const { status, refresh } = useLiveFeed(log.loadNew, CHAT_POLL_MS)
  const snapshot = useSyncExternalStore(log.subscribe, log.getSnapshot)

  const receive = (posted: PostedChatMessage) => {
    if (!log.receive(posted)) {
      refresh()
    }
  }
  useLiveUpdateEvent('chat', receive)

  return {
    status,
    messages: snapshot?.messages ?? [],
    hasOlder: snapshot?.hasOlder ?? false,
    firstLoadedId: snapshot?.firstLoadedId ?? 0,
    refresh,
    loadOlder: log.loadOlder,
    async send(body) {
      // The stream brings the message too, before or after this answer: the log holds it once.
      receive(await postChatMessage(body))
    },
  }
}
