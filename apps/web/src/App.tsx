import type { SubmitEvent } from 'react'
import { Navigate, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import './App.css'
import { AwaySummaryDialog } from './components/station/AwaySummaryDialog'
import { StationLayout } from './components/station/StationLayout'
import { AuthSessionProvider } from './features/auth/AuthSessionProvider'
import { JournalNotificationsProvider } from './features/journal/JournalNotificationsProvider'
import { useAuthSession } from './features/auth/useAuthSession'
import { CatalogProvider } from './features/catalog/CatalogProvider'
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

  const screen =
    location.pathname.startsWith('/station') ||
    location.pathname.startsWith('/journal') ||
    location.pathname.startsWith('/map') ||
    location.pathname.startsWith('/market') ||
    location.pathname.startsWith('/contracts') ||
    location.pathname.startsWith('/leaderboard') ||
    location.pathname.startsWith('/account')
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
    return null
  }

  return (
    <main
      className={`h-screen min-h-0 flex flex-col bg-slate-950 bg-cover bg-center bg-no-repeat p-5 text-slate-100 max-[740px]:p-3 ${screen === 'login' ? 'bw-bg-login' : 'bw-bg-station'}`}
    >
      <div className="min-h-0 flex-1">
        <Routes>
          <Route path="/" element={<Navigate replace to={hasSession ? '/station' : '/login'} />} />
          <Route
            path="/login"
            element={
              hasSession ? (
                <Navigate replace to="/station" />
              ) : (
                <LoginPage
                  onSignIn={handleSignIn}
                  onStartNow={handleStartNowAsGuest}
                  onGoogleSignIn={handleGoogleSignIn}
                />
              )
            }
          />
          <Route
            element={
              !hasSession ? (
                <Navigate replace to="/login" />
              ) : (
                <StationProvider>
                  <WalletProvider>
                    <JournalNotificationsProvider>
                      <StationLayout>
                        <CatalogProvider>
                          <AwaySummaryDialog />
                          <Outlet />
                        </CatalogProvider>
                      </StationLayout>
                    </JournalNotificationsProvider>
                  </WalletProvider>
                </StationProvider>
              )
            }
          >
            <Route path="/station/*" element={<StationPage />} />
            <Route path="/journal" element={<JournalPage />} />
            <Route path="/map" element={<MapPage />} />
            <Route path="/market" element={<MarketPage />} />
            <Route path="/contracts" element={<ContractsPage />} />
            <Route path="/leaderboard" element={<LeaderboardPage />} />
            <Route path="/account" element={<AccountPage />} />
          </Route>
          <Route path="*" element={<Navigate replace to={hasSession ? '/station' : '/login'} />} />
        </Routes>
      </div>
    </main>
  )
}

function App() {
  return (
    <AuthSessionProvider>
      <AppRoutes />
    </AuthSessionProvider>
  )
}

export default App
