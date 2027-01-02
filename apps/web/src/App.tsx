import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Suspense, type SubmitEvent, useEffect } from 'react'
import { Navigate, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import './App.css'
import { AmbientBackdrop } from './components/canvas/AmbientBackdrop'
import { GameUnreachableScreen } from './components/errors/GameUnreachableScreen'
import { lazyPage } from './components/errors/lazyPage'
import { AppErrorBoundary, RouteErrorBoundary } from './components/errors/RouteErrorBoundary'
import { ErrorState, LoadingState } from './components/feedback/StateMessages'
import { SiteLayout } from './components/site/SiteLayout'
import { stationSecondaryButtonClassName } from './components/styles'
import { AuthSessionProvider } from './features/auth/AuthSessionProvider'
import { useAuthSession } from './features/auth/useAuthSession'
import { useGoogleAccountOfferEnd } from './features/auth/useGoogleAccountOffer'
import { STORE_PATH } from './features/shop/shopModels'
import {
  ABOUT_PATH,
  CHAT_REPORT_PATH,
  CONTACT_PATH,
  FORGOT_PASSWORD_PATH,
  HELP_PATH,
  LEGAL_NOTICE_PATH,
  PRIVACY_PATH,
  RESET_PASSWORD_PATH,
  SALES_TERMS_PATH,
  TERMS_PATH,
} from './features/site/sitePaths'
import { isNativeApp } from './native/nativeApp'
import { useIsAppOutdated } from './native/outdatedApp'
import { LoginPage } from './pages/LoginPage'

/** The providers and the layout around the shell pages. */
const authenticatedShell = lazyPage(() =>
  import('./components/station/AuthenticatedShell').then((module) => module.AuthenticatedShell),
)

/** At `/` without a session, and at `/about`. */
const landingPage = lazyPage(() =>
  import('./pages/LandingPage').then((module) => module.LandingPage),
)

/**
 * The pages of the authenticated shell: the route path, the name for the loading and error states,
 * and the lazy page. Each one renders inside its own error boundary (`RouteErrorBoundary`), and a
 * path under one of them shows the station background.
 */
const SHELL_PAGES = [
  {
    path: '/station/*',
    name: t`station`,
    ...lazyPage(() => import('./pages/StationPage').then((module) => module.StationPage)),
  },
  {
    path: '/journal',
    name: t`journal`,
    ...lazyPage(() => import('./pages/JournalPage').then((module) => module.JournalPage)),
  },
  {
    path: '/map',
    name: t`map`,
    ...lazyPage(() => import('./pages/MapPage').then((module) => module.MapPage)),
  },
  {
    path: '/market',
    name: t`market`,
    ...lazyPage(() => import('./pages/MarketPage').then((module) => module.MarketPage)),
  },
  {
    path: '/contracts',
    name: t`contracts`,
    ...lazyPage(() => import('./pages/ContractsPage').then((module) => module.ContractsPage)),
  },
  {
    path: '/leaderboard',
    name: t`leaderboard`,
    ...lazyPage(() => import('./pages/LeaderboardPage').then((module) => module.LeaderboardPage)),
  },
  {
    path: STORE_PATH,
    name: t`store`,
    ...lazyPage(() => import('./pages/StorePage').then((module) => module.StorePage)),
  },
  {
    path: '/account',
    name: t`account`,
    ...lazyPage(() => import('./pages/AccountPage').then((module) => module.AccountPage)),
  },
]

/** The pages of the public site, open with and without a session, in the frame of `SiteLayout`. */
const SITE_PAGES = [
  {
    path: HELP_PATH,
    name: t`help`,
    ...lazyPage(() => import('./pages/HelpPage').then((module) => module.HelpPage)),
  },
  {
    path: CONTACT_PATH,
    name: t`contact`,
    ...lazyPage(() => import('./pages/ContactPage').then((module) => module.ContactPage)),
  },
  {
    path: FORGOT_PASSWORD_PATH,
    name: t`password`,
    ...lazyPage(() =>
      import('./pages/ForgotPasswordPage').then((module) => module.ForgotPasswordPage),
    ),
  },
  {
    path: RESET_PASSWORD_PATH,
    name: t`password`,
    ...lazyPage(() =>
      import('./pages/ResetPasswordPage').then((module) => module.ResetPasswordPage),
    ),
  },
  {
    path: CHAT_REPORT_PATH,
    name: t`report`,
    ...lazyPage(() => import('./pages/ChatReportPage').then((module) => module.ChatReportPage)),
  },
  {
    path: TERMS_PATH,
    name: t`terms`,
    ...lazyPage(() => import('./pages/legal/TermsPage').then((module) => module.TermsPage)),
  },
  {
    path: SALES_TERMS_PATH,
    name: t`terms of sale`,
    ...lazyPage(() =>
      import('./pages/legal/SalesTermsPage').then((module) => module.SalesTermsPage),
    ),
  },
  {
    path: PRIVACY_PATH,
    name: t`privacy`,
    ...lazyPage(() => import('./pages/legal/PrivacyPage').then((module) => module.PrivacyPage)),
  },
  {
    path: LEGAL_NOTICE_PATH,
    name: t`legal notice`,
    ...lazyPage(() =>
      import('./pages/legal/LegalNoticePage').then((module) => module.LegalNoticePage),
    ),
  },
  // Any address that no other route takes.
  {
    path: '*',
    name: t`requested`,
    ...lazyPage(() => import('./pages/NotFoundPage').then((module) => module.NotFoundPage)),
  },
]

type ShellPage = (typeof SHELL_PAGES)[number]

/** How long after the current page the other pages are downloaded. */
const PRELOAD_DELAY_MS = 2_000

/** The path prefix of a shell page: its path without the trailing `/*`. */
function shellPathPrefix(page: ShellPage): string {
  return page.path.replace(/\/\*$/, '')
}

/**
 * Root web application shell and route composition.
 */
function AppRoutes() {
  const navigate = useNavigate()
  const location = useLocation()
  const isAppOutdated = useIsAppOutdated()
  const {
    hasSession,
    isBootstrapping,
    bootstrapFailure,
    retryBootstrap,
    forgetSession,
    startNowAsGuest,
    signIn,
    signInWithGoogleToken,
    signInWithAppleToken,
  } = useAuthSession()

  useGoogleAccountOfferEnd(hasSession)

  const shellPage = SHELL_PAGES.find((page) => location.pathname.startsWith(shellPathPrefix(page)))
  const sitePage =
    location.pathname === '/' || location.pathname === ABOUT_PATH
      ? landingPage
      : SITE_PAGES.find((page) => page.path === location.pathname)

  // Alongside the session check, since these pages show whatever it answers, and most visitors of
  // `/` have no session.
  useEffect(() => sitePage?.preload(), [sitePage])

  // The current page downloads with the shell, not after the catalog. The others follow, so that a
  // navigation shows them at once, even in a tab older than the last deployment.
  useEffect(() => {
    if (!hasSession) {
      return
    }
    shellPage?.preload()
    const timer = window.setTimeout(
      () => SHELL_PAGES.forEach((page) => page.preload()),
      PRELOAD_DELAY_MS,
    )
    return () => window.clearTimeout(timer)
  }, [hasSession, shellPage])

  useEffect(() => {
    if (!isBootstrapping && isNativeApp()) {
      void import('./native/setUpNativeApp').then(({ hideSplashScreen }) => hideSplashScreen())
    }
  }, [isBootstrapping])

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

  async function handleAppleSignIn(idToken: string) {
    await signInWithAppleToken(idToken)
    navigate('/station')
  }

  if (isBootstrapping) {
    return (
      <main className="grid h-screen place-items-center bg-slate-950 p-5 text-slate-100">
        <LoadingState showsText>
          <Trans>Starting Beltwork...</Trans>
        </LoadingState>
      </main>
    )
  }

  if (isAppOutdated) {
    return (
      <main className="grid h-dvh place-content-center justify-items-start gap-3 bg-slate-950 p-5 text-slate-100">
        <h1 className="m-0 text-xl font-semibold">
          <Trans>Update Beltwork</Trans>
        </h1>
        <p className="m-0">
          <Trans>
            This version is too old for the game. Get the new one from the store of your phone. Your
            station is safe.
          </Trans>
        </p>
        <button
          type="button"
          className={stationSecondaryButtonClassName}
          onClick={() => window.location.reload()}
        >
          <Trans>Try again</Trans>
        </button>
      </main>
    )
  }

  if (bootstrapFailure === 'unreachable') {
    return <GameUnreachableScreen onRetry={retryBootstrap} />
  }

  if (bootstrapFailure !== null) {
    return (
      <main className="grid h-dvh place-content-center justify-items-start gap-3 bg-slate-950 p-5 text-slate-100">
        <ErrorState
          message={t`Your sign-in could not be read from this phone. Try again first: signing in again gives up a guest station that was never saved to an account.`}
          onRetry={retryBootstrap}
        />
        <button
          type="button"
          className={stationSecondaryButtonClassName}
          onClick={() => void forgetSession()}
        >
          <Trans>Sign in again</Trans>
        </button>
      </main>
    )
  }

  const landing = isNativeApp() ? (
    // The landing page presents the game to a visitor who has not got it yet.
    <Navigate replace to="/login" />
  ) : (
    <RouteErrorBoundary pageName={t`landing`}>
      <Suspense
        fallback={
          <div className="grid h-screen place-items-center">
            <LoadingState showsText>
              <Trans>Starting Beltwork...</Trans>
            </LoadingState>
          </div>
        }
      >
        <landingPage.Component onStartNow={handleStartNowAsGuest} />
      </Suspense>
    </RouteErrorBoundary>
  )

  return (
    <Routes>
      <Route path="/" element={hasSession ? <Navigate replace to="/station" /> : landing} />
      <Route path={ABOUT_PATH} element={landing} />
      <Route element={<SiteLayout />}>
        {SITE_PAGES.map((page) => (
          <Route
            key={page.path}
            path={page.path}
            element={
              <RouteErrorBoundary pageName={page.name}>
                <Suspense
                  fallback={
                    <LoadingState>
                      <Trans>Loading the {page.name} page...</Trans>
                    </LoadingState>
                  }
                >
                  <page.Component />
                </Suspense>
              </RouteErrorBoundary>
            }
          />
        ))}
      </Route>
      <Route element={<GameFrame screen={shellPage ? 'station' : 'login'} />}>
        <Route
          path="/login"
          element={
            hasSession ? (
              <Navigate replace to="/station" />
            ) : (
              <RouteErrorBoundary pageName={t`login`}>
                <LoginPage
                  onSignIn={handleSignIn}
                  onStartNow={handleStartNowAsGuest}
                  onGoogleSignIn={handleGoogleSignIn}
                  onAppleSignIn={handleAppleSignIn}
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
              <Suspense
                fallback={
                  <div className="grid h-full place-items-center">
                    <LoadingState showsText>
                      <Trans>Starting Beltwork...</Trans>
                    </LoadingState>
                  </div>
                }
              >
                <authenticatedShell.Component />
              </Suspense>
            )
          }
        >
          {SHELL_PAGES.map((page) => (
            <Route
              key={page.path}
              path={page.path}
              element={
                <RouteErrorBoundary pageName={page.name} homePath="/station">
                  <Suspense
                    fallback={
                      <LoadingState>
                        <Trans>Loading the {page.name} page...</Trans>
                      </LoadingState>
                    }
                  >
                    <page.Component />
                  </Suspense>
                </RouteErrorBoundary>
              }
            />
          ))}
        </Route>
      </Route>
    </Routes>
  )
}

/** Around the login page and the shell: the height of the window, over a painted background. */
function GameFrame({ screen }: { screen: 'station' | 'login' }) {
  return (
    // The shell docks its bars to the edges of the window, so only the login page has a margin here.
    <main
      className={`relative isolate flex h-dvh min-h-0 flex-col text-slate-100 ${screen === 'login' ? 'p-5 max-[740px]:p-3' : ''}`}
    >
      {/* Fixed to the window, since a page taller than the window overflows `main`. */}
      <div
        aria-hidden="true"
        className={`fixed inset-0 -z-10 bg-slate-950 bg-cover bg-center bg-no-repeat ${screen === 'login' ? 'bw-bg-login' : 'bw-bg-station'}`}
      >
        <AmbientBackdrop strength={screen === 'login' ? 1 : 0.45} />
      </div>
      <div className="relative z-10 min-h-0 flex-1">
        <Outlet />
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
