import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { requestErrorMessage } from '../../api/requestErrorMessage'
import { chatActionButtonClassName } from './chatStyles'

type BlockedNoticeProps = {
  name: string
  /** Rejects when the request fails. */
  onUndo: () => Promise<void>
}

/** Says why the messages of a player just went away. It takes the focus that went with them. */
export function BlockedNotice({ name, onUndo }: BlockedNoticeProps) {
  const undoRef = useRef<HTMLButtonElement>(null)
  const [isUndoing, setIsUndoing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    undoRef.current?.focus()
  }, [])

  async function handleUndo() {
    setIsUndoing(true)
    setError(null)
    try {
      await onUndo()
    } catch (undoError) {
      setError(requestErrorMessage(undoError, t`The player is still blocked. Try again.`))
      setIsUndoing(false)
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-slate-300/20 px-3 py-2 text-xs text-slate-300">
      <p role="status" className="m-0 min-w-0 flex-1 break-words">
        <Trans>
          You no longer see messages from {name}. You can change this on the{' '}
          <Link to="/account" className="text-sky-200 underline underline-offset-2">
            account page
          </Link>
          .
        </Trans>
      </p>
      <button
        ref={undoRef}
        type="button"
        disabled={isUndoing}
        onClick={() => void handleUndo()}
        className={chatActionButtonClassName}
      >
        <Trans>Undo</Trans>
      </button>
      {error === null ? null : (
        <p role="alert" className="m-0 w-full text-rose-200">
          {error}
        </p>
      )}
    </div>
  )
}
