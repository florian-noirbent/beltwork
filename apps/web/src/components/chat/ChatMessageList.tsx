import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import type { ChatMessage } from '@beltwork/contracts'
import { useLayoutEffect, useRef, useState } from 'react'
import type { WorldChatFeed } from '../../features/chat/worldChatContext'
import { EmptyState, ErrorState, LoadingState } from '../feedback/StateMessages'
import { ChatMessageItem } from './ChatMessageItem'

/** How far from the end, in pixels, the list still counts as scrolled to the end. */
const END_TOLERANCE_PX = 40

type ChatMessageListProps = {
  chat: WorldChatFeed
  /** Rejects when the request fails. */
  onBlock: (message: ChatMessage) => Promise<void>
}

/**
 * The list follows new messages while it is scrolled to the end, and always follows the player's
 * own. It is a `log`, so a screen reader announces the messages that arrive.
 */
export function ChatMessageList({ chat, onBlock }: ChatMessageListProps) {
  const { messages, hasOlder } = chat
  const listRef = useRef<HTMLDivElement>(null)
  const isAtEndRef = useRef(true)
  const heightRef = useRef(0)
  const [isLoadingOlder, setIsLoadingOlder] = useState(false)
  const [hasOlderFailed, setHasOlderFailed] = useState(false)
  /** The message whose actions are open. */
  const [openId, setOpenId] = useState<number | null>(null)
  const now = new Date()

  const oldestId = messages[0]?.id
  const newest = messages.at(-1)
  const newestId = newest?.id
  const isNewestOwn = newest?.is_own ?? false

  // Older messages were put on top: keep the ones on screen where they were.
  useLayoutEffect(() => {
    const list = listRef.current
    if (list !== null && !isAtEndRef.current) {
      list.scrollTop += list.scrollHeight - heightRef.current
    }
  }, [oldestId])

  useLayoutEffect(() => {
    const list = listRef.current
    if (list !== null && (isAtEndRef.current || isNewestOwn)) {
      list.scrollTop = list.scrollHeight
      isAtEndRef.current = true
    }
  }, [newestId, isNewestOwn])

  useLayoutEffect(() => {
    heightRef.current = listRef.current?.scrollHeight ?? 0
  }, [messages])

  function handleScroll() {
    const list = listRef.current
    if (list !== null) {
      isAtEndRef.current =
        list.scrollHeight - list.scrollTop - list.clientHeight <= END_TOLERANCE_PX
    }
  }

  async function handleLoadOlder() {
    setIsLoadingOlder(true)
    setHasOlderFailed(false)
    // Reading older messages: do not jump back to the end, even in a list too short to scroll.
    isAtEndRef.current = false
    try {
      await chat.loadOlder()
    } catch {
      setHasOlderFailed(true)
    } finally {
      setIsLoadingOlder(false)
    }
  }

  return (
    <div
      ref={listRef}
      role="log"
      aria-label={t`Messages`}
      tabIndex={0}
      onScroll={handleScroll}
      className="min-h-0 flex-1 overflow-y-auto p-3 [overflow-anchor:none]"
    >
      {chat.status === 'loading' ? (
        <LoadingState>
          <Trans>Loading the chat...</Trans>
        </LoadingState>
      ) : null}
      {chat.status === 'error' ? (
        <ErrorState message={t`The chat could not be loaded.`} onRetry={chat.refresh} />
      ) : null}
      {chat.status === 'ready' && messages.length === 0 ? (
        <EmptyState>
          <Trans>No message yet. Say hello to the belt.</Trans>
        </EmptyState>
      ) : null}
      {hasOlder ? (
        <button
          type="button"
          disabled={isLoadingOlder}
          onClick={() => void handleLoadOlder()}
          className="mb-3 w-full cursor-pointer rounded-md border border-slate-300/20 px-3 py-1 text-xs text-slate-300 transition hover:text-sky-100 disabled:cursor-not-allowed"
        >
          {isLoadingOlder ? t`Loading...` : t`Show older messages`}
        </button>
      ) : null}
      {hasOlderFailed ? (
        <ErrorState size="xs" message={t`The older messages could not be loaded.`} />
      ) : null}
      <ol className="m-0 grid list-none gap-3 p-0">
        {messages.map((message) => (
          <ChatMessageItem
            key={message.id}
            message={message}
            now={now}
            isOpen={openId === message.id}
            onToggle={() => setOpenId(openId === message.id ? null : message.id)}
            onBlock={onBlock}
          />
        ))}
      </ol>
    </div>
  )
}
