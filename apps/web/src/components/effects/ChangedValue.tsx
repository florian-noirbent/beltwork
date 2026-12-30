import { type ReactNode, useState } from 'react'

type ChangedValueProps = {
  value: number
  children: ReactNode
}

/** What stands for a number, such as a price. It flashes green when the number rises, coral when it falls. */
export function ChangedValue({ value, children }: ChangedValueProps) {
  const [shown, setShown] = useState({ value, count: 0, className: '' })
  if (shown.value !== value) {
    setShown({
      value,
      count: shown.count + 1,
      className: value > shown.value ? 'animate-value-flash-up' : 'animate-value-flash-down',
    })
  }
  return (
    // Another key plays the animation again.
    <span key={shown.count} className={shown.className}>
      {children}
    </span>
  )
}
