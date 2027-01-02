import { t } from '@lingui/core/macro'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Route, Routes, StaticRouter } from 'react-router-dom'
import { SiteLayout } from '../components/site/SiteLayout'
import {
  AuthSessionContext,
  type AuthSessionContextValue,
} from '../features/auth/authSessionContext'
import {
  ABOUT_PATH,
  CONTACT_PATH,
  HELP_PATH,
  LEGAL_NOTICE_PATH,
  PRIVACY_PATH,
  SALES_TERMS_PATH,
  TERMS_PATH,
} from '../features/site/sitePaths'
import { documentTitle } from '../hooks/useDocumentTitle'
import { ContactPage } from '../pages/ContactPage'
import { HelpPage } from '../pages/HelpPage'
import { LANDING_TITLE } from '../pages/landing/landingTitle'
import { LandingPage } from '../pages/LandingPage'
import { LegalNoticePage } from '../pages/legal/LegalNoticePage'
import { PrivacyPage } from '../pages/legal/PrivacyPage'
import { SalesTermsPage } from '../pages/legal/SalesTermsPage'
import { TermsPage } from '../pages/legal/TermsPage'
import { LoginPage } from '../pages/LoginPage'
import type { PrerenderedPage } from './prerenderedLanguage'

type PublicPage = {
  path: string
  canonicalPath?: string
  title: string
  description: string
  /** Inside `SiteLayout`, or a page with a frame of its own. */
  isSitePage: boolean
  element: ReactNode
}

const never = () => Promise.reject(new Error('a prerendered page takes no input'))

const landing = {
  title: LANDING_TITLE,
  description: t`Run a trading station in the asteroid belt. Mine, refine and trade in a free online game you play in the browser, a few minutes at a time.`,
  isSitePage: false,
  element: <LandingPage onStartNow={never} />,
}

/** What a search engine may list. Everything else needs a session or a link from an email. */
const PUBLIC_PAGES: readonly PublicPage[] = [
  { path: '/', ...landing },
  { path: ABOUT_PATH, canonicalPath: '/', ...landing },
  {
    path: '/login',
    title: documentTitle(t`Log in`),
    description: t`Log in to Beltwork, or start a station in the asteroid belt in one click, without an account.`,
    isSitePage: false,
    element: (
      <main className="relative p-5">
        <LoginPage
          onSignIn={never}
          onStartNow={never}
          onGoogleSignIn={never}
          onAppleSignIn={never}
        />
      </main>
    ),
  },
  {
    path: HELP_PATH,
    title: documentTitle(t`Help`),
    description: t`How to play Beltwork: your first hour, your station, trading, contracts, your account, the store, and what to do when something stops.`,
    isSitePage: true,
    element: <HelpPage />,
  },
  {
    path: CONTACT_PATH,
    title: documentTitle(t`Contact`),
    description: t`Write to the team behind Beltwork with a question, a bug or a player to report. We answer by email.`,
    isSitePage: true,
    element: <ContactPage />,
  },
  {
    path: TERMS_PATH,
    title: documentTitle(t`Terms of use`),
    description: t`The rules for playing Beltwork. You accept them when you start a station.`,
    isSitePage: true,
    element: <TermsPage />,
  },
  {
    path: SALES_TERMS_PATH,
    title: documentTitle(t`Terms of sale`),
    description: t`What you can buy in Beltwork, how you pay, and when you get your money back.`,
    isSitePage: true,
    element: <SalesTermsPage />,
  },
  {
    path: PRIVACY_PATH,
    title: documentTitle(t`Privacy policy`),
    description: t`Which data Beltwork keeps, why and for how long, who else receives it, and your rights.`,
    isSitePage: true,
    element: <PrivacyPage />,
  },
  {
    path: LEGAL_NOTICE_PATH,
    title: documentTitle(t`Legal notice`),
    description: t`Who is behind Beltwork, and how to reach us.`,
    isSitePage: true,
    element: <LegalNoticePage />,
  },
]

/** What a visitor without a session has. The pages read nothing else of it while they render. */
const visitor = { hasSession: false, isBootstrapping: false } as AuthSessionContextValue

export function renderPages(basename: string): PrerenderedPage[] {
  return PUBLIC_PAGES.map(
    ({ path, canonicalPath = path, title, description, isSitePage, element }) => ({
      path,
      canonicalPath,
      title,
      description,
      html: renderToStaticMarkup(
        <AuthSessionContext.Provider value={visitor}>
          <StaticRouter basename={basename} location={`${basename}${path}`}>
            <Routes>
              <Route element={isSitePage ? <SiteLayout /> : undefined}>
                <Route path={path} element={element} />
              </Route>
            </Routes>
          </StaticRouter>
        </AuthSessionContext.Provider>,
      ),
    }),
  )
}
