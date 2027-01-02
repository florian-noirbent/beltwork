import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Link } from 'react-router-dom'
import {
  ABOUT_PATH,
  CONTACT_PATH,
  HELP_PATH,
  LEGAL_NOTICE_PATH,
  PRIVACY_PATH,
  SALES_TERMS_PATH,
  TERMS_PATH,
} from '../../features/site/sitePaths'
import { siteContentClassName } from './siteStyles'

const SOURCE_CODE_URL = 'https://github.com/florian-noirbent/beltwork'

const links = [
  { to: ABOUT_PATH, label: t`About` },
  { to: HELP_PATH, label: t`Help` },
  { to: CONTACT_PATH, label: t`Contact` },
  { to: TERMS_PATH, label: t`Terms` },
  { to: SALES_TERMS_PATH, label: t`Terms of sale` },
  { to: PRIVACY_PATH, label: t`Privacy` },
  { to: LEGAL_NOTICE_PATH, label: t`Legal notice` },
]

const linkClassName =
  'inline-flex min-h-11 items-center px-2.5 transition-colors hover:text-slate-50'

/** The bottom of the landing page and of every page of the site. */
export function SiteFooter() {
  return (
    <footer className="border-t border-slate-300/14">
      <div className={`${siteContentClassName} py-6 text-sm text-slate-300`}>
        <nav aria-label={t`Footer`}>
          <ul className="m-0 -mx-2.5 flex list-none flex-wrap gap-x-1 p-0">
            {links.map(({ to, label }) => (
              <li key={to}>
                <Link to={to} className={linkClassName}>
                  {label}
                </Link>
              </li>
            ))}
            <li>
              <a href={SOURCE_CODE_URL} className={linkClassName}>
                <Trans>Source code</Trans>
              </a>
            </li>
          </ul>
        </nav>
        <p className="mt-3 mb-0">
          <Trans>© 2026 Beltwork</Trans>
        </p>
      </div>
    </footer>
  )
}
