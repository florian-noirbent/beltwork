import { useRef, useState, type KeyboardEvent } from 'react'
import { useWorldChat } from '../../features/chat/useWorldChat'
import { ChatMessageForm } from './ChatMessageForm'
import { ChatMessageList } from './ChatMessageList'

/** The id of the chat panel, which the chat bar controls. */
const CHAT_PANEL_ID = 'world-chat-panel'

/** The largest unread count written out. */
const MAX_UNREAD_SHOWN = 99

/**
 * The world chat of the shell: a bar at the bottom of every page with the last message and the
 * number of unread ones, which opens the conversation in a panel above it.
 *
 * The bar takes its own row under the page, and sticks to the bottom of the window on a page longer
 * than it, so it hides nothing at the end of the page. The panel is not modal: the page behind it
 * stays usable. Opening it moves the focus to the message field, and Escape inside it closes it and
 * gives the focus back to the bar.
 */
export function WorldChat() {
  const chat = useWorldChat()
  const [isOpen, setIsOpen] = useState(false)
  /** The newest message shown when the panel was last closed. */
  const [readId, setReadId] = useState(0)
  const barRef = useRef<HTMLButtonElement>(null)

  const latest = chat.messages.at(-1)
  const unreadCount = isOpen
    ? 0
    : chat.messages.filter(
        (message) => !message.is_own && message.id > Math.max(readId, chat.firstLoadedId),
      ).length
  const unreadLabel = unreadCount > MAX_UNREAD_SHOWN ? `${MAX_UNREAD_SHOWN}+` : String(unreadCount)

  function close() {
    setReadId(latest?.id ?? 0)
    setIsOpen(false)
  }

  function handlePanelKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.stopPropagation()
      close()
      barRef.current?.focus()
    }
  }

  return (
    <div className="sticky bottom-0 z-20 mt-3">
      {isOpen ? (
        <section
          id={CHAT_PANEL_ID}
          aria-label="World chat"
          onKeyDown={handlePanelKeyDown}
          className="absolute bottom-full left-0 mb-2 flex h-[min(28rem,60vh)] w-full flex-col overflow-hidden rounded-xl border border-slate-300/25 bg-slate-950/95 shadow-2xl backdrop-blur-md sm:w-96"
        >
          <ChatMessageList chat={chat} />
          <ChatMessageForm onSend={chat.send} />
        </section>
      ) : null}
      <button
        ref={barRef}
        type="button"
        aria-expanded={isOpen}
        aria-controls={isOpen ? CHAT_PANEL_ID : undefined}
        aria-label={unreadCount > 0 ? `World chat, ${unreadLabel} unread` : 'World chat'}
        onClick={() => (isOpen ? close() : setIsOpen(true))}
        className="flex w-full cursor-pointer items-center gap-3 rounded-md border border-slate-300/20 bg-slate-950/90 px-3 py-2 text-left text-sm text-slate-200 backdrop-blur-md transition hover:border-sky-300/40"
      >
        <span className="shrink-0 text-sky-100">World chat</span>
        {unreadCount > 0 ? (
          <span className="shrink-0 rounded-full bg-sky-700 px-2 py-0.5 text-xs font-semibold text-sky-50">
            {unreadLabel}
          </span>
        ) : null}
        <span className="min-w-0 flex-1 truncate text-slate-300">
          {latest !== undefined && !isOpen ? `${latest.author_name}: ${latest.body}` : ''}
        </span>
        <span aria-hidden="true" className="shrink-0 text-slate-300">
          {isOpen ? 'Close' : 'Open'}
        </span>
      </button>
    </div>
  )
}
