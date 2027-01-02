import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Link } from 'react-router-dom'
import { PRIVACY_PATH, SALES_TERMS_PATH, TERMS_PATH } from '../../features/site/sitePaths'
import { isNativeApp } from '../../native/nativeApp'

const linkClassName = 'text-sky-200 underline underline-offset-2'

/**
 * What a buyer must have read before they buy, beside each button that starts a purchase. In a phone
 * app its store decides on refunds, and Apple asks for the links to the terms of use and the privacy policy.
 */
export function SaleConditions({ refunds }: { refunds: string }) {
  return (
    <p className="m-0 text-xs text-slate-300">
      {isNativeApp() ? t`Refunds follow the rules of the store you pay in.` : refunds}{' '}
      <Link to={SALES_TERMS_PATH} className={linkClassName}>
        <Trans>Terms of sale</Trans>
      </Link>
      {isNativeApp() ? (
        <>
          {' '}
          <Link to={TERMS_PATH} className={linkClassName}>
            <Trans>Terms of use</Trans>
          </Link>{' '}
          <Link to={PRIVACY_PATH} className={linkClassName}>
            <Trans>Privacy</Trans>
          </Link>
        </>
      ) : null}
    </p>
  )
}
