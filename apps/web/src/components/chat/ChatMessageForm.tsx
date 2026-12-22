import { CHAT_MESSAGE_MAX_LENGTH, chatMessageBodySchema } from '@beltwork/contracts'
import { useEffect, useRef, useState, type SubmitEvent } from 'react'
import { apiErrorCodeOf } from '../../api/errors'
import { stationButtonClassName } from '../../pages/styles'

type ChatMessageFormProps = {
  /** Posts a message. Rejects when the API refuses it. */
  onSend: (body: string) => Promise<void>
}

/** Says why a message was not sent. */
function sendErrorMessage(error: unknown): string {
  const code = apiErrorCodeOf(error)
  return code === 'chat_too_fast' || code === 'rate_limited'
    ? 'You are sending messages too fast. Wait a moment and try again.'
    : 'The message could not be sent. Try again.'
}

/**
 * The message field of the world chat. It takes the focus when the panel opens. Enter sends the
 * message; a message that was not sent stays in the field with the reason above it.
 */
export function ChatMessageForm({ onSend }: ChatMessageFormProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState('')
  const [isSending, setIsSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const canSend = !isSending && chatMessageBodySchema.safeParse(draft).success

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
    try {
      await onSend(draft)
      setDraft('')
    } catch (sendError) {
      setError(sendErrorMessage(sendError))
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
