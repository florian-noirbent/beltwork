import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Link } from 'react-router-dom'
import { SitePage } from '../components/site/SitePage'
import { siteButtonClassName, siteSecondaryButtonClassName } from '../components/site/siteStyles'
import { useAuthSession } from '../features/auth/useAuthSession'
import { HELP_PATH } from '../features/site/sitePaths'

export function NotFoundPage() {
  const { hasSession } = useAuthSession()

  return (
    <SitePage
      title={t`Page not found`}
      intro={t`Nothing orbits at this address. The link may be old or mistyped.`}
    >
      <div className="flex flex-wrap gap-3">
        <Link to={hasSession ? '/station' : '/'} className={siteButtonClassName}>
          {hasSession ? t`Go to your station` : t`Go to the home page`}
        </Link>
        <Link to={HELP_PATH} className={siteSecondaryButtonClassName}>
          <Trans>Read the help</Trans>
        </Link>
      </div>
    </SitePage>
  )
}
