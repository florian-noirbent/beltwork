import type { BlockedPlayer, PostedChatMessage } from '@beltwork/contracts'
import { type ReactNode, useCallback, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useLiveFeed } from '../../hooks/useLiveFeed'
import { useLiveUpdateEvent } from '../liveUpdates/useLiveUpdates'
import { blockPlayer, postChatMessage, unblockPlayer } from './api'
import { createChatLog } from './chatLog'
import { WorldChatContext, type WorldChatFeed } from './worldChatContext'

/** While the page is visible and the live update stream is not open. */
const CHAT_POLL_MS = 10_000

/**
 * The world chat of the shell, for the chat bar and the list of blocked players.
 *
 * The `chat` events of the live update stream bring the new messages (ADR-0014). The chat loads
 * when the stream opens, when a message shows that an earlier one was missed, and every
 * `CHAT_POLL_MS` while the stream is not open. It starts over when messages were removed.
 */
export function WorldChatProvider({ children }: { children: ReactNode }) {
  const [log] = useState(createChatLog)
  const { status, refresh } = useLiveFeed(log.loadNew, CHAT_POLL_MS)
  const snapshot = useSyncExternalStore(log.subscribe, log.getSnapshot)

  const receive = useCallback(
    (posted: PostedChatMessage) => {
      if (!log.receive(posted)) {
        refresh()
      }
    },
    [log, refresh],
  )
  useLiveUpdateEvent('chat', receive)
  useLiveUpdateEvent('chat_removed', () => {
    // A failed load leaves the messages on screen until the next one.
    log.reload().catch(refresh)
  })

  /** One at a time, since each answer holds the whole list. */
  const lastBlockChange = useRef<Promise<unknown>>(Promise.resolve())
  const changeBlocks = useCallback(
    (request: () => Promise<readonly BlockedPlayer[]>): Promise<void> => {
      const change = lastBlockChange.current.then(request).then(log.setBlockedPlayers)
      lastBlockChange.current = change.catch(() => undefined)
      return change
    },
    [log],
  )

  const chat = useMemo((): WorldChatFeed => {
    const blockedPlayers = snapshot?.blockedPlayers ?? []
    const blockedIds = new Set<string | null>(blockedPlayers.map(({ player_id }) => player_id))
    return {
      status,
      messages: (snapshot?.messages ?? []).filter(({ author_id }) => !blockedIds.has(author_id)),
      hasOlder: snapshot?.hasOlder ?? false,
      firstLoadedId: snapshot?.firstLoadedId ?? 0,
      blockedPlayers,
      refresh,
      loadOlder: log.loadOlder,
      async send(body) {
        // The stream brings the message too, before or after this answer: the log holds it once.
        receive(await postChatMessage(body))
      },
      block: (playerId) => changeBlocks(() => blockPlayer(playerId)),
      unblock: (playerId) => changeBlocks(() => unblockPlayer(playerId)),
    }
  }, [changeBlocks, log, receive, refresh, snapshot, status])

  return <WorldChatContext.Provider value={chat}>{children}</WorldChatContext.Provider>
}
