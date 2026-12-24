import type { ReactNode, SubmitEvent } from 'react'
import { Navigate, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import './App.css'
import { AmbientBackdrop } from './components/canvas/AmbientBackdrop'
import { AppErrorBoundary, RouteErrorBoundary } from './components/errors/RouteErrorBoundary'
import { LoadingState } from './components/feedback/StateMessages'
import { AwaySummaryDialog } from './components/station/AwaySummaryDialog'
import { StationLayout } from './components/station/StationLayout'
import { AuthSessionProvider } from './features/auth/AuthSessionProvider'
import { JournalNotificationsProvider } from './features/journal/JournalNotificationsProvider'
import { useAuthSession } from './features/auth/useAuthSession'
import { CatalogProvider } from './features/catalog/CatalogProvider'
import { LiveUpdatesProvider } from './features/liveUpdates/LiveUpdatesProvider'
import { StationProvider } from './features/station/StationProvider'
import { WalletProvider } from './features/wallet/WalletProvider'
import { AccountPage } from './pages/AccountPage'
import { ContractsPage } from './pages/ContractsPage'
import { JournalPage } from './pages/JournalPage'
import { LeaderboardPage } from './pages/LeaderboardPage'
import { LoginPage } from './pages/LoginPage'
import { MapPage } from './pages/MapPage'
import { MarketPage } from './pages/MarketPage'
import { StationPage } from './pages/StationPage'

/** A page of the authenticated shell: its route path, its name for the error fallback, the page. */
type ShellPage = {
  path: string
  name: string
  element: ReactNode
}

/**
 * The pages of the authenticated shell. Each one renders inside its own error boundary
 * (`RouteErrorBoundary`), and a path under one of them shows the station background.
 */
const SHELL_PAGES: readonly ShellPage[] = [
  { path: '/station/*', name: 'station', element: <StationPage /> },
  { path: '/journal', name: 'journal', element: <JournalPage /> },
  { path: '/map', name: 'map', element: <MapPage /> },
  { path: '/market', name: 'market', element: <MarketPage /> },
  { path: '/contracts', name: 'contracts', element: <ContractsPage /> },
  { path: '/leaderboard', name: 'leaderboard', element: <LeaderboardPage /> },
  { path: '/account', name: 'account', element: <AccountPage /> },
]

/** The path prefix of a shell page: its path without the trailing `/*`. */
function shellPathPrefix(page: ShellPage): string {
  return page.path.replace(/\/\*$/, '')
}

/**
 * Root web application shell and route composition.
 *
 * @returns App-level route tree and page layout container.
 */
function AppRoutes() {
  const navigate = useNavigate()
  const location = useLocation()
  const { hasSession, isBootstrapping, startNowAsGuest, signIn, signInWithGoogleToken } =
    useAuthSession()

  const screen = SHELL_PAGES.some((page) => location.pathname.startsWith(shellPathPrefix(page)))
    ? 'station'
    : 'login'

  /**
   * Starts a guest session and routes to station view.
   */
  async function handleStartNowAsGuest() {
    const didStart = await startNowAsGuest()
    if (didStart) {
      navigate('/station')
    }
  }

  /**
   * Handles login form submission and routes to station view.
   *
   * @param event Login form submit event.
   */
  async function handleSignIn(event: SubmitEvent<HTMLFormElement>) {
    const didSignIn = await signIn(event)
    if (didSignIn) {
      navigate('/station')
    }
  }

  async function handleGoogleSignIn(idToken: string) {
    const didSignIn = await signInWithGoogleToken(idToken)
    if (didSignIn) {
      navigate('/station')
    }
  }

  if (isBootstrapping) {
    return (
      <main className="grid h-screen place-items-center bg-slate-950 p-5 text-slate-100">
        <LoadingState>Starting Beltwork...</LoadingState>
      </main>
    )
  }

  return (
    <main className="relative isolate flex h-screen min-h-0 flex-col p-5 text-slate-100 max-[740px]:p-3">
      {/* Fixed to the window, since a page taller than the window overflows `main`. */}
      <div
        aria-hidden="true"
        className={`fixed inset-0 -z-10 bg-slate-950 bg-cover bg-center bg-no-repeat ${screen === 'login' ? 'bw-bg-login' : 'bw-bg-station'}`}
      >
        <AmbientBackdrop strength={screen === 'login' ? 1 : 0.45} />
      </div>
      <div className="relative z-10 min-h-0 flex-1">
        <Routes>
          <Route path="/" element={<Navigate replace to={hasSession ? '/station' : '/login'} />} />
          <Route
            path="/login"
            element={
              hasSession ? (
                <Navigate replace to="/station" />
              ) : (
                <RouteErrorBoundary pageName="login">
                  <LoginPage
                    onSignIn={handleSignIn}
                    onStartNow={handleStartNowAsGuest}
                    onGoogleSignIn={handleGoogleSignIn}
                  />
                </RouteErrorBoundary>
              )
            }
          />
          <Route
            element={
              !hasSession ? (
                <Navigate replace to="/login" />
              ) : (
                <LiveUpdatesProvider>
                  <StationProvider>
                    <WalletProvider>
                      <JournalNotificationsProvider>
                        <StationLayout>
                          <CatalogProvider>
                            <AwaySummaryDialog />
                            {/* Keyed by the page (the first segment of the path), so a new page
                                fades in while moves inside one page keep it mounted. */}
                            <div
                              key={location.pathname.split('/')[1]}
                              className="min-w-0 min-h-0 flex-1 flex flex-col animate-fade-in"
                            >
                              <Outlet />
                            </div>
                          </CatalogProvider>
                        </StationLayout>
                      </JournalNotificationsProvider>
                    </WalletProvider>
                  </StationProvider>
                </LiveUpdatesProvider>
              )
            }
          >
            {SHELL_PAGES.map((page) => (
              <Route
                key={page.path}
                path={page.path}
                element={
                  <RouteErrorBoundary pageName={page.name} homePath="/station">
                    {page.element}
                  </RouteErrorBoundary>
                }
              />
            ))}
          </Route>
          <Route path="*" element={<Navigate replace to={hasSession ? '/station' : '/login'} />} />
        </Routes>
      </div>
    </main>
  )
}

function App() {
  return (
    <AppErrorBoundary>
      <AuthSessionProvider>
        <AppRoutes />
      </AuthSessionProvider>
    </AppErrorBoundary>
  )
}

export default App
