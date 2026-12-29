import { Link } from 'react-router-dom'
import { SALES_TERMS_PATH } from '../../features/site/sitePaths'

/** What a buyer must have read before they buy, beside each button that starts a purchase. */
export function SaleConditions({ refunds }: { refunds: string }) {
  return (
    <p className="m-0 text-xs text-slate-300">
      {refunds}{' '}
      <Link to={SALES_TERMS_PATH} className="text-sky-200 underline underline-offset-2">
        Terms of sale
      </Link>
    </p>
  )
}
