import type { ReactNode } from 'react'
import { stationButtonClassName } from '../../pages/styles'

/**
 * The three states that every page and panel shows while its data is not there. `LoadingState` is a
 * polite live region (`role="status"`), `ErrorState` an alert (`role="alert"`), and `EmptyState`
 * plain text, since nothing failed.
 */

type StateMessageSize = 'sm' | 'xs'

const sizeClassName: Record<StateMessageSize, string> = {
  sm: 'text-sm',
  xs: 'text-xs',
}

type StateMessageProps = {
  children: ReactNode
  size?: StateMessageSize
}

export function LoadingState({ children, size = 'sm' }: StateMessageProps) {
  return (
    <p role="status" className={`m-0 ${sizeClassName[size]} text-slate-300`}>
      {children}
    </p>
  )
}

export function EmptyState({ children, size = 'sm' }: StateMessageProps) {
  return <p className={`m-0 ${sizeClassName[size]} text-slate-300`}>{children}</p>
}

type ErrorStateProps = {
  message: ReactNode
  /** Without it the state shows no button. */
  onRetry?: () => void
  retryLabel?: string
  size?: StateMessageSize
}

export function ErrorState({
  message,
  onRetry,
  retryLabel = 'Retry',
  size = 'sm',
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      className={`grid justify-items-start gap-2 ${sizeClassName[size]} text-rose-200`}
    >
      <p className="m-0">{message}</p>
      {onRetry ? (
        <button type="button" className={stationButtonClassName} onClick={onRetry}>
          {retryLabel}
        </button>
      ) : null}
    </div>
  )
}
