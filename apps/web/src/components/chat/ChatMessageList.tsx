import { useLayoutEffect, useRef, useState } from 'react'
import type { WorldChatFeed } from '../../features/chat/useWorldChat'
import { EmptyState, ErrorState, LoadingState } from '../feedback/StateMessages'
import { formatChatTime } from './chatTime'

/** How far from the end, in pixels, the list still counts as scrolled to the end. */
const END_TOLERANCE_PX = 40

type ChatMessageListProps = {
  chat: WorldChatFeed
}

/**
 * The messages of the world chat, the newest at the bottom, with a button for older ones at the
 * top. The list follows new messages while it is scrolled to the end, and always follows the
 * player's own; it stays in place when the player reads further up or loads older messages.
 *
 * It is a `log`, so a screen reader announces the messages that arrive while it is open.
 */
export function ChatMessageList({ chat }: ChatMessageListProps) {
  const { messages, hasOlder } = chat
  const listRef = useRef<HTMLDivElement>(null)
  const isAtEndRef = useRef(true)
  const heightRef = useRef(0)
  const [isLoadingOlder, setIsLoadingOlder] = useState(false)
  const [hasOlderFailed, setHasOlderFailed] = useState(false)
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

  // A message arrived at the end.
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
      aria-label="Messages"
      tabIndex={0}
      onScroll={handleScroll}
      className="min-h-0 flex-1 overflow-y-auto p-3 [overflow-anchor:none]"
    >
      {chat.status === 'loading' ? <LoadingState>Loading the chat...</LoadingState> : null}
      {chat.status === 'error' ? (
        <ErrorState message="The chat could not be loaded." onRetry={chat.refresh} />
      ) : null}
      {chat.status === 'ready' && messages.length === 0 ? (
        <EmptyState>No message yet. Say hello to the belt.</EmptyState>
      ) : null}
      {hasOlder ? (
        <button
          type="button"
          disabled={isLoadingOlder}
          onClick={() => void handleLoadOlder()}
          className="mb-3 w-full cursor-pointer rounded-md border border-slate-300/20 px-3 py-1 text-xs text-slate-300 transition hover:text-sky-100 disabled:cursor-not-allowed"
        >
          {isLoadingOlder ? 'Loading...' : 'Show older messages'}
        </button>
      ) : null}
      {hasOlderFailed ? (
        <ErrorState size="xs" message="The older messages could not be loaded." />
      ) : null}
      <ol className="m-0 grid list-none gap-3 p-0">
        {messages.map((message) => (
          <li key={message.id} className="min-w-0 text-sm">
            <p className="m-0 flex items-baseline gap-2">
              <span
                className={`min-w-0 truncate font-semibold ${message.is_own ? 'text-teal-200' : 'text-sky-200'}`}
              >
                {message.author_name}
              </span>
              <time dateTime={message.sent_at} className="shrink-0 text-xs text-slate-400">
                {formatChatTime(new Date(message.sent_at), now)}
              </time>
            </p>
            <p className="m-0 break-words text-slate-100">{message.body}</p>
          </li>
        ))}
      </ol>
    </div>
  )
}
