import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { stationButtonClassName, stationSectionWrapperClassName } from '../styles'
import { ErrorBoundary } from './ErrorBoundary'
import { PageLoadError } from './lazyPage'

type RouteErrorBoundaryProps = {
  /** As the fallback names it: "The market page could not be displayed." */
  pageName: string
  /**
   * Where the fallback's link leads. Without it, or on a page under that path, there is no link.
   */
  homePath?: string
  children: ReactNode
}

/**
 * The error boundary of one route: the shell around it keeps working. It uses the path as its
 * `resetKey`, because the routes share one boundary position in the outlet and React keeps its
 * state from one page to the next.
 * A page whose code failed to download offers a reload, since a retry cannot work.
 */
export function RouteErrorBoundary({ pageName, homePath, children }: RouteErrorBoundaryProps) {
  const { pathname } = useLocation()
  return (
    <ErrorBoundary
      resetKey={pathname}
      fallback={(reset, error) => (
        <section aria-label={t`Page error`} className={stationSectionWrapperClassName}>
          {error instanceof PageLoadError ? (
            <div role="alert" className="grid justify-items-start gap-2 text-sm text-rose-200">
              <p className="m-0">
                <Trans>The {pageName} page could not be loaded.</Trans>
              </p>
              <p className="m-0 text-slate-300">
                <Trans>
                  Beltwork may have been updated, or the connection was lost. Reload the page to
                  continue.
                </Trans>
              </p>
            </div>
          ) : (
            <div role="alert" className="grid justify-items-start gap-2 text-sm text-rose-200">
              <p className="m-0">
                <Trans>The {pageName} page could not be displayed.</Trans>
              </p>
              <p className="m-0 text-slate-300">
                <Trans>Try again. If it fails again, reload the page or open another page.</Trans>
              </p>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3">
            {error instanceof PageLoadError ? (
              <button
                type="button"
                className={stationButtonClassName}
                onClick={() => window.location.reload()}
              >
                <Trans>Reload the page</Trans>
              </button>
            ) : (
              <button type="button" className={stationButtonClassName} onClick={reset}>
                <Trans>Try again</Trans>
              </button>
            )}
            {homePath !== undefined && !pathname.startsWith(homePath) ? (
              <Link to={homePath} className="text-sm text-sky-200 underline">
                <Trans>Back to the station</Trans>
              </Link>
            ) : null}
          </div>
        </section>
      )}
    >
      {children}
    </ErrorBoundary>
  )
}

/**
 * The last boundary, for an error in the shell or in a provider. Nothing of the app is left to
 * show, so it offers a reload of the whole page.
 */
export function AppErrorBoundary({ children }: { children: ReactNode }) {
  return (
    <ErrorBoundary
      fallback={() => (
        <section
          aria-label={t`Application error`}
          className={`${stationSectionWrapperClassName} mx-auto mt-16 max-w-xl`}
        >
          <div role="alert" className="grid gap-2 text-sm text-rose-200">
            <p className="m-0">
              <Trans>Beltwork could not be displayed.</Trans>
            </p>
            <p className="m-0 text-slate-300">
              <Trans>Your station keeps running on the server. Reload the page to continue.</Trans>
            </p>
          </div>
          <button
            type="button"
            className={`${stationButtonClassName} justify-self-start`}
            onClick={() => window.location.reload()}
          >
            <Trans>Reload the page</Trans>
          </button>
        </section>
      )}
    >
      {children}
    </ErrorBoundary>
  )
}
