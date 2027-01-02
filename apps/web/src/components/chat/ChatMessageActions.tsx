import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import type { ChatMessage, ChatReportReason } from '@beltwork/contracts'
import { useEffect, useRef, useState } from 'react'
import { apiErrorCodeOf } from '../../api/errors'
import { requestErrorMessage } from '../../api/requestErrorMessage'
import { reportChatMessage } from '../../features/chat/api'
import { chatActionButtonClassName } from './chatStyles'
import { CHAT_REPORT_REASON_LABELS } from './chatReportReasons'

const REASONS = Object.entries(CHAT_REPORT_REASON_LABELS) as [ChatReportReason, string][]

const MESSAGE_GONE = t`This message is already gone.`

type ChatMessageActionsProps = {
  id: string
  message: ChatMessage
  /** Rejects when the request fails. */
  onBlock: () => Promise<void>
}

function reportErrorMessage(error: unknown): string {
  return apiErrorCodeOf(error) === 'chat_message_not_found'
    ? MESSAGE_GONE
    : requestErrorMessage(error, t`The report could not be sent. Try again.`)
}

/** Under a message of another player: report it with a reason, or block its author. */
export function ChatMessageActions({ id, message, onBlock }: ChatMessageActionsProps) {
  const groupRef = useRef<HTMLDivElement>(null)
  const [step, setStep] = useState<'choose' | 'reason' | 'reported'>('choose')
  const [isBusy, setIsBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // They open under the last message too, out of sight. Each step replaces the pressed button.
  useEffect(() => {
    groupRef.current?.focus({ preventScroll: true })
    groupRef.current?.scrollIntoView({ block: 'nearest' })
  }, [step])

  async function run(request: () => Promise<void>, messageOf: (error: unknown) => string) {
    setIsBusy(true)
    setError(null)
    try {
      await request()
    } catch (requestError) {
      setError(messageOf(requestError))
    } finally {
      setIsBusy(false)
    }
  }

  const report = (reason: ChatReportReason) =>
    run(async () => {
      await reportChatMessage(message.id, reason)
      setStep('reported')
    }, reportErrorMessage)

  const block = () =>
    run(onBlock, (blockError) =>
      apiErrorCodeOf(blockError) === 'player_not_found'
        ? MESSAGE_GONE
        : requestErrorMessage(blockError, t`The player could not be blocked. Try again.`),
    )

  return (
    <div
      ref={groupRef}
      id={id}
      role="group"
      aria-label={t`Actions on the message of ${message.author_name}`}
      tabIndex={-1}
      className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-300 outline-none"
    >
      {step === 'reason' ? (
        <>
          <span className="w-full">
            <Trans>What is wrong with it?</Trans>
          </span>
          {REASONS.map(([reason, label]) => (
            <button
              key={reason}
              type="button"
              disabled={isBusy}
              onClick={() => void report(reason)}
              className={chatActionButtonClassName}
            >
              {label}
            </button>
          ))}
        </>
      ) : (
        <>
          {step === 'reported' ? (
            <span role="status" className="text-emerald-200">
              <Trans>Reported. We will look at it.</Trans>
            </span>
          ) : (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => setStep('reason')}
              className={chatActionButtonClassName}
            >
              <Trans>Report message</Trans>
            </button>
          )}
          {message.author_id === null ? null : (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void block()}
              className={chatActionButtonClassName}
            >
              <Trans>Block player</Trans>
            </button>
          )}
        </>
      )}
      {error === null ? null : (
        <p role="alert" className="m-0 w-full text-rose-200">
          {error}
        </p>
      )}
    </div>
  )
}
