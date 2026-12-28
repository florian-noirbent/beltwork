import { Link } from 'react-router-dom'
import { SALES_TERMS_PATH } from '../../features/site/sitePaths'

/** What a buyer must have read before the payment form opens, beside each button that opens it. */
export function SaleConditions() {
  return (
    <p className="m-0 text-xs text-slate-300">
      You can withdraw within 14 days.{' '}
      <Link to={SALES_TERMS_PATH} className="text-sky-200 underline underline-offset-2">
        Terms of sale
      </Link>
    </p>
  )
}
