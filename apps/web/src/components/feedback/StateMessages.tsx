import type { ReactNode } from 'react'
import { stationButtonClassName } from '../../pages/styles'

/**
 * The three states every page and panel of the web client shows the same way while its data is
 * not there (roadmap item `P8-03`):
 *
 * - `LoadingState`: a request is on its way. It is a polite live region (`role="status"`), so a
 *   screen reader announces it without interrupting.
 * - `ErrorState`: a request failed. It is an alert (`role="alert"`), announced at once, with a
 *   retry button when the caller can try again.
 * - `EmptyState`: the data arrived and holds nothing to list. It is plain text: nothing failed.
 *
 * A page that shows a skeleton or a themed panel instead (the journal) keeps the same roles.
 */

/** The text size of a state message: `sm` on pages and panels, `xs` inside a small card. */
type StateMessageSize = 'sm' | 'xs'

const sizeClassName: Record<StateMessageSize, string> = {
  sm: 'text-sm',
  xs: 'text-xs',
}

type StateMessageProps = {
  children: ReactNode
  size?: StateMessageSize
}

/**
 * A request is loading.
 *
 * @param props The message, such as "Loading the market...", and its size.
 */
export function LoadingState({ children, size = 'sm' }: StateMessageProps) {
  return (
    <p role="status" className={`m-0 ${sizeClassName[size]} text-slate-300`}>
      {children}
    </p>
  )
}

/**
 * The data holds nothing to show.
 *
 * @param props The message, such as "No trip yet.", and its size.
 */
export function EmptyState({ children, size = 'sm' }: StateMessageProps) {
  return <p className={`m-0 ${sizeClassName[size]} text-slate-300`}>{children}</p>
}

type ErrorStateProps = {
  /** What could not be done, such as "The market could not be loaded." */
  message: ReactNode
  /** Tries again. Without it the state shows no button. */
  onRetry?: () => void
  /** The label of the retry button. */
  retryLabel?: string
  size?: StateMessageSize
}

/**
 * A request failed.
 *
 * @param props The message, the retry action and its label, and the size.
 */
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
