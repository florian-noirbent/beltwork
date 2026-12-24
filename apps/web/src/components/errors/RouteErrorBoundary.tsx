import type { ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { stationButtonClassName, stationSectionWrapperClassName } from '../../pages/styles'
import { ErrorBoundary } from './ErrorBoundary'
import { PageLoadError } from './lazyPage'

type RouteErrorBoundaryProps = {
  /** The page, as the fallback names it: "The market page could not be displayed." */
  pageName: string
  /**
   * Where the fallback's link leads. Without it, or on a page under that path, the fallback shows
   * no link.
   */
  homePath?: string
  children: ReactNode
}

/**
 * The error boundary of one route (roadmap item `P8-03`). A page that throws while rendering shows
 * this fallback in its place, and the shell around it (the menu, the credits, the status bar) keeps
 * working, so the player can open another page. Opening another address clears the error: the
 * boundary uses the path as its `resetKey`, because the routes share one boundary position in the
 * outlet and React keeps its state from one page to the next. A page whose code failed to download
 * (`PageLoadError`) offers a reload instead of a retry, which could not work.
 *
 * @param props The page name, the link of the fallback and the page.
 */
export function RouteErrorBoundary({ pageName, homePath, children }: RouteErrorBoundaryProps) {
  const { pathname } = useLocation()
  return (
    <ErrorBoundary
      resetKey={pathname}
      fallback={(reset, error) => (
        <section aria-label="Page error" className={stationSectionWrapperClassName}>
          {error instanceof PageLoadError ? (
            <div role="alert" className="grid justify-items-start gap-2 text-sm text-rose-200">
              <p className="m-0">The {pageName} page could not be loaded.</p>
              <p className="m-0 text-slate-300">
                Beltwork may have been updated, or the connection was lost. Reload the page to
                continue.
              </p>
            </div>
          ) : (
            <div role="alert" className="grid justify-items-start gap-2 text-sm text-rose-200">
              <p className="m-0">The {pageName} page could not be displayed.</p>
              <p className="m-0 text-slate-300">
                Try again. If it fails again, reload the page or open another page.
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
                Reload the page
              </button>
            ) : (
              <button type="button" className={stationButtonClassName} onClick={reset}>
                Try again
              </button>
            )}
            {homePath !== undefined && !pathname.startsWith(homePath) ? (
              <Link to={homePath} className="text-sm text-sky-200 underline">
                Back to the station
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
 * The last boundary, around every route and the shell (roadmap item `P8-03`). It catches what the
 * route boundaries do not: an error in the shell or in a provider. Nothing of the app is left to
 * show, so it offers a reload of the whole page.
 *
 * @param props The app.
 */
export function AppErrorBoundary({ children }: { children: ReactNode }) {
  return (
    <ErrorBoundary
      fallback={() => (
        <section
          aria-label="Application error"
          className={`${stationSectionWrapperClassName} mx-auto mt-16 max-w-xl`}
        >
          <div role="alert" className="grid gap-2 text-sm text-rose-200">
            <p className="m-0">Beltwork could not be displayed.</p>
            <p className="m-0 text-slate-300">
              Your station keeps running on the server. Reload the page to continue.
            </p>
          </div>
          <button
            type="button"
            className={`${stationButtonClassName} justify-self-start`}
            onClick={() => window.location.reload()}
          >
            Reload the page
          </button>
        </section>
      )}
    >
      {children}
    </ErrorBoundary>
  )
}
