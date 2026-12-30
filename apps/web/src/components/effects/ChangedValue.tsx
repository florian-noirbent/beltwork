import { type ReactNode, useState } from 'react'

type ChangedValueProps = {
  value: number
  children: ReactNode
}

/**
 * What stands for a number, such as a price. It flashes green when the number rises, coral when it
 * falls. Changes during a flash wait for no other one, so a busy market does not flicker.
 */
export function ChangedValue({ value, children }: ChangedValueProps) {
  const [shown, setShown] = useState({ value, className: '' })
  if (shown.value !== value) {
    const flash = value > shown.value ? 'animate-value-flash-up' : 'animate-value-flash-down'
    setShown({ value, className: shown.className === '' ? flash : shown.className })
  }
  return (
    <span
      className={shown.className}
      onAnimationEnd={() => setShown((current) => ({ ...current, className: '' }))}
    >
      {children}
    </span>
  )
}
