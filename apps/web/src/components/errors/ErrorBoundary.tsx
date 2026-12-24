import { Component, type ErrorInfo, type ReactNode } from 'react'

type ErrorBoundaryProps = {
  children: ReactNode
  /**
   * What to show instead of the children once one of them has thrown while rendering.
   *
   * @param reset Renders the children again.
   * @param error What was thrown.
   */
  fallback: (reset: () => void, error: unknown) => ReactNode
  /**
   * A value that names what the children show, such as the path of the page. When it changes, the
   * boundary renders the children again, so leaving a page that failed shows the next page.
   */
  resetKey?: string
  /** Called with each error caught, for a test or a future error report. */
  onError?: (error: Error, info: ErrorInfo) => void
}

type ErrorBoundaryState = {
  hasError: boolean
  error: unknown
}

/**
 * Catches an error thrown while its children render, and shows a fallback instead of unmounting the
 * whole app (roadmap item `P8-03`). React offers this only to class components. An error thrown in
 * an event handler or a promise is not caught here: the code that awaits it shows its own error
 * state (`ErrorState`).
 *
 * React itself still reports the error on the console in development. The web client has no error
 * report service, so `onError` is optional.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, error: null }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return { hasError: true, error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    this.props.onError?.(error, info)
  }

  componentDidUpdate(previous: ErrorBoundaryProps) {
    if (this.state.hasError && previous.resetKey !== this.props.resetKey) {
      this.reset()
    }
  }

  reset = () => {
    this.setState({ hasError: false, error: null })
  }

  render() {
    return this.state.hasError
      ? this.props.fallback(this.reset, this.state.error)
      : this.props.children
  }
}
