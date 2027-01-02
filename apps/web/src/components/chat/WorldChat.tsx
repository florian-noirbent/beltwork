import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import type { BlockedPlayer, ChatMessage } from '@beltwork/contracts'
import { useRef, useState, type KeyboardEvent } from 'react'
import { useWorldChat } from '../../features/chat/useWorldChat'
import { BlockedNotice } from './BlockedNotice'
import { ChatMessageForm } from './ChatMessageForm'
import { ChatMessageList } from './ChatMessageList'

const CHAT_PANEL_ID = 'world-chat-panel'

const MAX_UNREAD_SHOWN = 99

/**
 * The world chat of the shell: a bar docked to the bottom edge of the window on every page, which
 * opens the conversation in a panel above it. The panel is not modal: the page behind it stays usable.
 */
export function WorldChat() {
  const chat = useWorldChat()
  const [isOpen, setIsOpen] = useState(false)
  /** The newest message shown when the panel was last closed. */
  const [readId, setReadId] = useState(0)
  /** The player blocked last, until the panel closes. */
  const [justBlocked, setJustBlocked] = useState<BlockedPlayer | null>(null)
  const panelRef = useRef<HTMLElement>(null)
  const barRef = useRef<HTMLButtonElement>(null)

  const latest = chat.messages.at(-1)
  const unreadCount = isOpen
    ? 0
    : chat.messages.filter(
        (message) => !message.is_own && message.id > Math.max(readId, chat.firstLoadedId),
      ).length
  const unreadLabel = unreadCount > MAX_UNREAD_SHOWN ? `${MAX_UNREAD_SHOWN}+` : String(unreadCount)

  // One flash at a time, however fast the messages come.
  const [flash, setFlash] = useState({ unreadCount, isPlaying: false })
  if (flash.unreadCount !== unreadCount) {
    setFlash({
      unreadCount,
      isPlaying: unreadCount > 0 && (flash.isPlaying || unreadCount > flash.unreadCount),
    })
  }

  function close() {
    setReadId(latest?.id ?? 0)
    setJustBlocked(null)
    setIsOpen(false)
  }

  async function handleBlock({ author_id: playerId, author_name: name }: ChatMessage) {
    if (playerId !== null) {
      await chat.block(playerId)
      setJustBlocked({ player_id: playerId, display_name: name })
    }
  }

  async function handleUndoBlock(playerId: string) {
    await chat.unblock(playerId)
    setJustBlocked(null)
    // The pressed button is gone, and Escape must still close the panel.
    panelRef.current?.focus()
  }

  function handlePanelKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.stopPropagation()
      close()
      barRef.current?.focus()
    }
  }

  return (
    <div className="sticky bottom-0 z-20">
      {isOpen ? (
        <section
          ref={panelRef}
          tabIndex={-1}
          id={CHAT_PANEL_ID}
          aria-label={t`World chat`}
          onKeyDown={handlePanelKeyDown}
          className="absolute bottom-full left-0 flex h-[min(28rem,60dvh)] w-full flex-col overflow-hidden rounded-t-xl outline-none border border-slate-300/25 bg-slate-950/95 shadow-2xl backdrop-blur-md sm:w-96"
        >
          <ChatMessageList chat={chat} onBlock={handleBlock} />
          {justBlocked === null ? null : (
            <BlockedNotice
              key={justBlocked.player_id}
              name={justBlocked.display_name}
              onUndo={() => handleUndoBlock(justBlocked.player_id)}
            />
          )}
          <ChatMessageForm onSend={chat.send} />
        </section>
      ) : null}
      <button
        ref={barRef}
        type="button"
        aria-expanded={isOpen}
        aria-controls={isOpen ? CHAT_PANEL_ID : undefined}
        aria-label={unreadCount > 0 ? t`World chat, ${unreadLabel} unread` : t`World chat`}
        onClick={() => (isOpen ? close() : setIsOpen(true))}
        className="relative flex w-full cursor-pointer items-center gap-3 border-t border-slate-300/20 bg-slate-950/90 px-3 py-2 text-left text-sm text-slate-200 backdrop-blur-md transition hover:border-sky-300/40 lg:px-5"
      >
        {flash.isPlaying ? (
          <span
            aria-hidden="true"
            onAnimationEnd={() => setFlash((current) => ({ ...current, isPlaying: false }))}
            className="pointer-events-none absolute inset-0 animate-attention"
          />
        ) : null}
        <span className="shrink-0 text-sky-100">
          <Trans>World chat</Trans>
        </span>
        {unreadCount > 0 ? (
          <span className="shrink-0 rounded-full bg-sky-700 px-2 py-0.5 text-xs font-semibold text-sky-50">
            {unreadLabel}
          </span>
        ) : null}
        <span className="min-w-0 flex-1 truncate text-slate-300">
          {latest !== undefined && !isOpen ? `${latest.author_name}: ${latest.body}` : ''}
        </span>
        <span aria-hidden="true" className="shrink-0 text-slate-300">
          {isOpen ? t`Close` : t`Open`}
        </span>
      </button>
    </div>
  )
}
