import { CHAT_MESSAGE_MAX_LENGTH, chatMessageBodySchema } from '@beltwork/contracts'
import { useEffect, useRef, useState, type SubmitEvent } from 'react'
import { apiErrorCodeOf } from '../../api/errors'
import { chatBanSecondsOf } from '../../features/chat/chatBan'
import { useNowMs } from '../../hooks/useNowMs'
import { stationButtonClassName } from '../../pages/styles'
import { formatDuration } from '../formatDuration'

const COUNTDOWN_TICK_MS = 1000

type ChatMessageFormProps = {
  /** Posts a message. Rejects when the API refuses it. */
  onSend: (body: string) => Promise<void>
}

/** Says why a message was not sent. */
function sendErrorMessage(error: unknown): string {
  switch (apiErrorCodeOf(error)) {
    case 'chat_too_fast':
    case 'rate_limited':
      return 'You are sending messages too fast. Wait a moment and try again.'
    case 'chat_message_refused':
      return 'This message was not sent: it does not follow the chat rules (no abuse, sexual content, advertising or scams).'
    case 'chat_banned':
      return 'This message was not sent: an earlier one did not follow the chat rules, so you cannot write in the chat for a while.'
    case 'chat_check_unavailable':
      return 'Messages cannot be checked right now, so yours was not sent. Try again in a moment.'
    default:
      return 'The message could not be sent. Try again.'
  }
}

/**
 * The message field of the world chat. It takes the focus when the panel opens. Enter sends the
 * message; a message that was not sent stays in the field with the reason above it. While the player
 * is banned from posting, the field shows the time left and sends nothing.
 */
export function ChatMessageForm({ onSend }: ChatMessageFormProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState('')
  const [isSending, setIsSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** End of the ban from posting, on the browser's clock. */
  const [bannedUntilMs, setBannedUntilMs] = useState<number | null>(null)
  const nowMs = useNowMs(bannedUntilMs !== null, COUNTDOWN_TICK_MS)
  const banSecondsLeft =
    bannedUntilMs === null ? 0 : Math.max(0, Math.ceil((bannedUntilMs - nowMs) / 1000))
  const canSend =
    !isSending && banSecondsLeft === 0 && chatMessageBodySchema.safeParse(draft).success

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canSend) {
      return
    }
    setIsSending(true)
    setError(null)
    setBannedUntilMs(null)
    try {
      await onSend(draft)
      setDraft('')
    } catch (sendError) {
      setError(sendErrorMessage(sendError))
      const banSeconds = chatBanSecondsOf(sendError)
      setBannedUntilMs(banSeconds === null ? null : Date.now() + banSeconds * 1000)
    } finally {
      setIsSending(false)
    }
  }

  return (
    <form
      onSubmit={(event) => void handleSubmit(event)}
      className="grid gap-2 border-t border-slate-300/20 p-3"
    >
      {error !== null ? (
        <p role="alert" className="m-0 text-xs text-rose-200">
          {error}
        </p>
      ) : null}
      {banSecondsLeft > 0 ? (
        <p className="m-0 text-xs text-slate-300">
          You can write again in {formatDuration(banSecondsLeft)}.
        </p>
      ) : null}
      <div className="flex gap-2">
        <input
          ref={inputRef}
          type="text"
          aria-label="Message to all players"
          placeholder="Message all players"
          autoComplete="off"
          maxLength={CHAT_MESSAGE_MAX_LENGTH}
          readOnly={isSending}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          className="min-w-0 flex-1 rounded-md border border-slate-400/45 bg-slate-950/60 px-3 py-2 text-sm text-slate-100"
        />
        <button
          type="submit"
          disabled={!canSend}
          className={`${stationButtonClassName} disabled:cursor-not-allowed disabled:opacity-60`}
        >
          Send
        </button>
      </div>
    </form>
  )
}
