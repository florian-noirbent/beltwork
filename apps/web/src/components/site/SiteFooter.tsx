import { Link } from 'react-router-dom'
import {
  ABOUT_PATH,
  CONTACT_PATH,
  HELP_PATH,
  LEGAL_NOTICE_PATH,
  PRIVACY_PATH,
  SALES_TERMS_PATH,
  TERMS_PATH,
  WITHDRAWAL_PATH,
} from '../../features/site/sitePaths'
import { siteContentClassName } from './siteStyles'

const SOURCE_CODE_URL = 'https://github.com/florian-noirbent/beltwork'

const links = [
  { to: ABOUT_PATH, label: 'About' },
  { to: HELP_PATH, label: 'Help' },
  { to: CONTACT_PATH, label: 'Contact' },
  { to: TERMS_PATH, label: 'Terms' },
  { to: SALES_TERMS_PATH, label: 'Terms of sale' },
  { to: PRIVACY_PATH, label: 'Privacy' },
  { to: LEGAL_NOTICE_PATH, label: 'Legal notice' },
  { to: WITHDRAWAL_PATH, label: 'Withdraw from a purchase' },
]

const linkClassName =
  'inline-flex min-h-11 items-center px-2.5 transition-colors hover:text-slate-50'

/** The bottom of the landing page and of every page of the site. */
export function SiteFooter() {
  return (
    <footer className="border-t border-slate-300/14">
      <div className={`${siteContentClassName} py-6 text-sm text-slate-300`}>
        <nav aria-label="Footer">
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
                Source code
              </a>
            </li>
          </ul>
        </nav>
        <p className="mt-3 mb-0">Beltwork, a portfolio project</p>
      </div>
    </footer>
  )
}
