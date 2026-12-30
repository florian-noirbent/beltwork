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
  if (countsAfterMs === null) {
    return format(amount)
  }
  return (
    // The same elements once it has counted, so that a live region reads the amount once.
    <>
      <span aria-hidden="true" className="bw-figure">
        {format(shown)}
      </span>
      <span className="sr-only">{format(amount)}</span>
    </>
  )
}
