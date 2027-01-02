import { t } from '@lingui/core/macro'
import type { ReactNode } from 'react'
import { stationButtonClassName } from '../styles'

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

const skeletonWidths: Record<StateMessageSize, readonly string[]> = {
  sm: ['w-3/5', 'w-full', 'w-4/5'],
  xs: ['w-2/5'],
}

type LoadingStateProps = StateMessageProps & {
  /** The words show instead of the shape of the content: they say what the player waits for. */
  showsText?: boolean
}

export function LoadingState({ children, size = 'sm', showsText = false }: LoadingStateProps) {
  if (showsText) {
    return (
      <p role="status" className={`m-0 ${sizeClassName[size]} text-slate-300`}>
        {children}
      </p>
    )
  }
  return (
    // A fast answer comes before the shapes show.
    <div
      role="status"
      className={`grid w-full max-w-sm animate-fade-in gap-2 py-1 [animation-delay:120ms] ${sizeClassName[size]}`}
    >
      <span className="sr-only">{children}</span>
      {skeletonWidths[size].map((width) => (
        <span key={width} aria-hidden="true" className={`bw-skeleton block h-3.5 ${width}`} />
      ))}
    </div>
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
  retryLabel = t`Retry`,
  size = 'sm',
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      className={`grid animate-notice-in justify-items-start gap-2 ${sizeClassName[size]} text-rose-200`}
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
