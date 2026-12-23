import type { ChatMessage, PostedChatMessage } from '@beltwork/contracts'
import { useState, useSyncExternalStore } from 'react'
import { useLiveFeed } from '../../hooks/useLiveFeed'
import { useLiveUpdateEvent } from '../liveUpdates/useLiveUpdates'
import { postChatMessage } from './api'
import { createChatLog } from './chatLog'

/**
 * Milliseconds between two polls of the chat while the page is visible and the live update stream
 * is not open. A transport setting of the client, not a game rule.
 */
export const CHAT_POLL_MS = 10_000

/** The world chat as the shell shows it. */
export type WorldChatFeed = {
  /** `loading` until the first answer, then `ready`, or `error` when nothing was ever loaded. */
  status: 'loading' | 'ready' | 'error'
  /** Oldest first. */
  messages: readonly ChatMessage[]
  /** Whether older messages can be loaded. */
  hasOlder: boolean
  /** The newest message when the chat first loaded; a message after it is news. */
  firstLoadedId: number
  /** Loads the new messages now. */
  refresh: () => void
  /** Loads the page before the oldest message. Rejects when the request fails. */
  loadOlder: () => Promise<void>
  /** Posts a message and shows it. Rejects when the API refuses it. */
  send: (body: string) => Promise<void>
}

/**
 * The world chat: the newest messages, then what is posted while the shell is open. The `chat`
 * events of the live update stream (ADR-0014) bring the new messages, so an open stream needs no
 * request for them. The chat loads when the stream opens, when a message shows that an earlier one
 * was missed, and every `CHAT_POLL_MS` while the stream is not open (`useLiveFeed`).
 *
 * @returns The messages and the actions on them.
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
