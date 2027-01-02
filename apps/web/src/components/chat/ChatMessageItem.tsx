import { t } from '@lingui/core/macro'
import type { ChatMessage } from '@beltwork/contracts'
import { useId } from 'react'
import { UiIcon } from '../icons/UiIcon'
import { ChatMessageActions } from './ChatMessageActions'
import { formatChatTime } from './chatTime'

type ChatMessageItemProps = {
  message: ChatMessage
  now: Date
  /** Whether the actions are shown. */
  isOpen: boolean
  onToggle: () => void
  /** Rejects when the request fails. */
  onBlock: (message: ChatMessage) => Promise<void>
}

export function ChatMessageItem({ message, now, isOpen, onToggle, onBlock }: ChatMessageItemProps) {
  const actionsId = useId()

  return (
    <li className="min-w-0 animate-notice-in text-sm">
      <div className="flex items-center gap-2">
        <span
          className={`min-w-0 truncate font-semibold ${message.is_own ? 'text-teal-200' : 'text-sky-200'}`}
        >
          {message.author_name}
        </span>
        <time dateTime={message.sent_at} className="shrink-0 text-xs text-slate-400">
          {formatChatTime(new Date(message.sent_at), now)}
        </time>
        {message.is_own ? null : (
          // Taller than its line for a finger, without making the line taller.
          <button
            type="button"
            aria-label={t`Report or block ${message.author_name}`}
            aria-expanded={isOpen}
            aria-controls={isOpen ? actionsId : undefined}
            onClick={onToggle}
            className="-my-3 ml-auto grid size-11 shrink-0 cursor-pointer place-items-center rounded-md text-slate-400 transition hover:text-sky-100 sm:-my-1.5 sm:size-8"
          >
            <UiIcon name="more" />
          </button>
        )}
      </div>
      <p className="m-0 break-words text-slate-100">{message.body}</p>
      {isOpen ? (
        <ChatMessageActions id={actionsId} message={message} onBlock={() => onBlock(message)} />
      ) : null}
    </li>
  )
}
