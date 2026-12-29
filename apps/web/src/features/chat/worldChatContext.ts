import type { BlockedPlayer, ChatMessage } from '@beltwork/contracts'
import { createContext } from 'react'

export type WorldChatFeed = {
  /** `error` when nothing was ever loaded. */
  status: 'loading' | 'ready' | 'error'
  /** Oldest first, without those of blocked players. */
  messages: readonly ChatMessage[]
  hasOlder: boolean
  /** The newest message when the chat first loaded. A later one is news. */
  firstLoadedId: number
  /** The last one blocked first. */
  blockedPlayers: readonly BlockedPlayer[]
  refresh: () => void
  /** Rejects when the request fails. */
  loadOlder: () => Promise<void>
  /** Rejects when the API refuses the message. */
  send: (body: string) => Promise<void>
  /** Hides the player's messages, also those already on screen. Rejects when the request fails. */
  block: (playerId: string) => Promise<void>
  /** Rejects when the request fails. */
  unblock: (playerId: string) => Promise<void>
}

export const WorldChatContext = createContext<WorldChatFeed | null>(null)
