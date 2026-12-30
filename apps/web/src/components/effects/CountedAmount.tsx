import { useCountUp } from '../../hooks/useCountUp'

type CountedAmountProps = {
  amount: number
  format: (amount: number) => string
  /** Counts up from zero after this time. `null` shows the amount at once. */
  countsAfterMs: number | null
}

/** An amount that may count up. Assistive technology reads only the full amount. */
export function CountedAmount({ amount, format, countsAfterMs }: CountedAmountProps) {
  const shown = useCountUp(amount, countsAfterMs === null ? null : { delayMs: countsAfterMs })
  if (shown === amount) {
    return format(amount)
  }
  return (
    <span className="bw-figure">
      <span aria-hidden="true">{format(shown)}</span>
      <span className="sr-only">{format(amount)}</span>
    </span>
  )
}
