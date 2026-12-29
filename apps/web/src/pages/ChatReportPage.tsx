import {
  CHAT_SUSPENSION_DAYS,
  type ChatDecision,
  type ChatReportReason,
  type ChatReportView,
  type ChatSuspensionDays,
} from '@beltwork/contracts'
import { useCallback, useEffect, useState } from 'react'
import { apiErrorCodeOf } from '../api/errors'
import { requestErrorMessage } from '../api/requestErrorMessage'
import { CHAT_REPORT_REASON_LABELS } from '../components/chat/chatReportReasons'
import { formatChatDate } from '../components/chat/chatTime'
import { ErrorState, LoadingState } from '../components/feedback/StateMessages'
import { SitePage } from '../components/site/SitePage'
import { siteSecondaryButtonClassName } from '../components/site/siteStyles'
import { decideOnChatReport, fetchChatReport } from '../features/chat/api'
import { useHashToken } from '../hooks/useHashToken'

function suspensionLabel(days: ChatSuspensionDays): string {
  return days === null ? 'For good' : days === 1 ? '1 day' : `${days} days`
}

/** Opened by the publisher from the email about a report, `/chat-report#token=...`. */
export function ChatReportPage() {
  const token = useHashToken()

  return (
    <SitePage title="Reported message">
      {token === null ? <UnknownReport /> : <Report key={token} token={token} />}
    </SitePage>
  )
}

/** Each reason once, with how many players gave it when it is more than one. */
function reasonSummary(reasons: readonly ChatReportReason[]): string {
  return [...new Set(reasons)]
    .map((reason) => {
      const count = reasons.filter((other) => other === reason).length
      return CHAT_REPORT_REASON_LABELS[reason] + (count > 1 ? ` (${count})` : '')
    })
    .join('; ')
}

function UnknownReport() {
  return (
    <p role="alert" className="m-0 text-lg leading-relaxed text-slate-100">
      This link does not work. Open it again from the email about the report.
    </p>
  )
}

function Report({ token }: { token: string }) {
  const [report, setReport] = useState<ChatReportView | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [isBusy, setIsBusy] = useState(false)
  const [isConfirming, setIsConfirming] = useState(false)

  async function decide(decision: ChatDecision) {
    setIsBusy(true)
    setError(null)
    try {
      setReport(await decideOnChatReport(token, decision))
    } catch (requestError) {
      setError(requestError)
    } finally {
      setIsBusy(false)
      setIsConfirming(false)
    }
  }
  const load = useCallback(() => fetchChatReport(token).then(setReport, setError), [token])

  useEffect(() => {
    void load()
  }, [load])

  if (apiErrorCodeOf(error) === 'chat_report_not_found') {
    return <UnknownReport />
  }
  if (report === null) {
    return error === null ? (
      <LoadingState>Loading the report...</LoadingState>
    ) : (
      <ErrorState
        message="The report could not be loaded."
        onRetry={() => {
          setError(null)
          void load()
        }}
      />
    )
  }

  const { message, reasons, suspension, is_author_deleted: isAuthorDeleted } = report

  return (
    <div className="grid gap-8 text-base text-slate-200">
      <div>
        <p className="m-0 text-slate-300">
          <span className="font-semibold text-slate-50">{message.author_name}</span>,{' '}
          {formatChatDate(new Date(message.sent_at))}
        </p>
        <blockquote className="m-0 mt-2 border-l-2 border-slate-300/30 pl-4 text-lg break-words text-slate-50">
          {message.body}
        </blockquote>
        <p className="mt-3 mb-0 text-slate-300">Reported as: {reasonSummary(reasons)}</p>
      </div>

      {error === null ? null : (
        <p role="alert" className="m-0 text-rose-200">
          {requestErrorMessage(error, 'That did not work. Try again.')}
        </p>
      )}

      <section aria-label="Messages" className="grid justify-items-start gap-3">
        <h2 className="m-0 text-xl font-medium text-slate-50">Messages</h2>
        {message.is_removed ? (
          <p role="status" className="m-0">
            The reported message is no longer in the chat.
          </p>
        ) : (
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void decide({ action: 'remove_message' })}
            className={siteSecondaryButtonClassName}
          >
            Remove this message
          </button>
        )}
        {isConfirming ? (
          // "Keep them" comes first, where a double click on the first button lands.
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => setIsConfirming(false)}
              className={siteSecondaryButtonClassName}
            >
              Keep them
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void decide({ action: 'remove_all_messages' })}
              className={siteSecondaryButtonClassName}
            >
              Remove them all for good
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={isBusy}
            onClick={() => setIsConfirming(true)}
            className={siteSecondaryButtonClassName}
          >
            Remove all messages of {message.author_name}
          </button>
        )}
      </section>

      <section aria-label="Author" className="grid justify-items-start gap-3">
        <h2 className="m-0 text-xl font-medium text-slate-50">Stop them from chatting</h2>
        {isAuthorDeleted ? (
          <p className="m-0">This player no longer exists, so there is nobody to stop.</p>
        ) : (
          <>
            <p role="status" className="m-0">
              {suspension === null
                ? 'They can chat. Stopping them removes this message too.'
                : suspension.until === null
                  ? 'They cannot chat any more.'
                  : `They cannot chat until ${formatChatDate(new Date(suspension.until))}.`}
            </p>
            <div className="flex flex-wrap gap-2">
              {CHAT_SUSPENSION_DAYS.map((days) => (
                <button
                  key={String(days)}
                  type="button"
                  disabled={isBusy}
                  onClick={() => void decide({ action: 'suspend', days })}
                  className={siteSecondaryButtonClassName}
                >
                  {suspensionLabel(days)}
                </button>
              ))}
            </div>
            {suspension === null ? null : (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void decide({ action: 'lift_suspension' })}
                className={siteSecondaryButtonClassName}
              >
                Let them chat again
              </button>
            )}
          </>
        )}
      </section>
    </div>
  )
}
