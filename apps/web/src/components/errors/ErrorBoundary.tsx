import { Component, type ErrorInfo, type ReactNode } from 'react'

type ErrorBoundaryProps = {
  children: ReactNode
  fallback: (reset: () => void, error: unknown) => ReactNode
  /**
   * When it changes, the boundary renders the children again, so leaving a page that failed shows
   * the next page.
   */
  resetKey?: string
  onError?: (error: Error, info: ErrorInfo) => void
}

type ErrorBoundaryState = {
  hasError: boolean
  error: unknown
}

/**
 * Shows a fallback instead of unmounting the whole app. React offers this only to class components,
 * and it does not catch an error thrown in an event handler or a promise.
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
