import { Trans } from '@lingui/react/macro'
import { Link } from 'react-router-dom'
import { PRIVACY_PATH, TERMS_PATH } from '../../features/site/sitePaths'
import { siteLinkClassName } from './siteStyles'

/** Under each button that creates a player. */
export function StartConditions({ className = '' }: { className?: string }) {
  return (
    <p className={`m-0 text-xs leading-relaxed text-slate-300 ${className}`}>
      <Trans>
        By starting, you accept the{' '}
        <Link to={TERMS_PATH} className={siteLinkClassName}>
          terms
        </Link>{' '}
        and the{' '}
        <Link to={PRIVACY_PATH} className={siteLinkClassName}>
          privacy policy
        </Link>
        .
      </Trans>
    </p>
  )
}
