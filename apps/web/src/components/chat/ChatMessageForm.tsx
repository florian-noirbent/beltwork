import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { CHAT_MESSAGE_MAX_LENGTH, chatMessageBodySchema } from '@beltwork/contracts'
import { useEffect, useRef, useState, type SubmitEvent } from 'react'
import { Link } from 'react-router-dom'
import { apiErrorCodeOf } from '../../api/errors'
import { chatBanSecondsOf, chatSuspensionOf } from '../../features/chat/chatBan'
import { REPORT_PATH } from '../../features/site/sitePaths'
import { useNowMs } from '../../hooks/useNowMs'
import { stationButtonClassName } from '../styles'
import { formatDuration } from '../formatDuration'
import { formatChatDate } from './chatTime'

const COUNTDOWN_TICK_MS = 1000

type ChatMessageFormProps = {
  /** Rejects when the API refuses it. */
  onSend: (body: string) => Promise<void>
}

function suspendedMessage(until: string | null): string {
  return until === null
    ? t`This message was not sent: you cannot write in the chat, because of a report about your messages.`
    : t`This message was not sent: you cannot write in the chat until ${formatChatDate(new Date(until))}, because of a report about your messages.`
}

function sendErrorMessage(error: unknown): string {
  switch (apiErrorCodeOf(error)) {
    case 'chat_too_fast':
    case 'rate_limited':
      return t`You are sending messages too fast. Wait a moment and try again.`
    case 'chat_message_refused':
      return t`This message was not sent: an automated check found that it does not follow the chat rules (no abuse, sexual content, advertising or scams). Change it before you send it again.`
    case 'chat_banned':
      return t`This message was not sent: an automated check found that an earlier one did not follow the chat rules.`
    case 'chat_suspended':
      return suspendedMessage(chatSuspensionOf(error)?.until ?? null)
    case 'chat_check_unavailable':
      return t`Messages cannot be checked right now, so yours was not sent. Try again in a moment.`
    default:
      return t`The message could not be sent. Try again.`
  }
}

/**
 * A message that was not sent stays in the field, with the reason above it. While the player is
 * banned from posting, the field shows the time left and sends nothing.
 */
export function ChatMessageForm({ onSend }: ChatMessageFormProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState('')
  const [isSending, setIsSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** Whether the player may contest it: a check or a person refused this message or an earlier one. */
  const [isRefused, setIsRefused] = useState(false)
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
      const code = apiErrorCodeOf(sendError)
      setError(sendErrorMessage(sendError))
      setIsRefused(
        code === 'chat_message_refused' || code === 'chat_banned' || code === 'chat_suspended',
      )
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
          {isRefused ? (
            <>
              {' '}
              <Link to={REPORT_PATH} className="text-sky-200 underline underline-offset-2">
                <Trans>Think this is a mistake? Tell us</Trans>
              </Link>
            </>
          ) : null}
        </p>
      ) : null}
      {banSecondsLeft > 0 ? (
        <p className="m-0 text-xs text-slate-300">
          <Trans>You can write again in {formatDuration(banSecondsLeft)}.</Trans>
        </p>
      ) : null}
      <div className="flex gap-2">
        <input
          ref={inputRef}
          type="text"
          aria-label={t`Message to all players`}
          placeholder={t`Message all players`}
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
          <Trans>Send</Trans>
        </button>
      </div>
    </form>
  )
}
