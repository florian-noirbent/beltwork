import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { CargoBar } from './CargoBar'

it.each([
  { units: 0, capacity: 500, crates: 0, percent: '0' },
  { units: 1, capacity: 500, crates: 1, percent: '0' },
  { units: 499, capacity: 500, crates: 19, percent: '100' },
  { units: 500, capacity: 500, crates: 20, percent: '100' },
  { units: 900, capacity: 500, crates: 20, percent: '100' },
  { units: 0, capacity: 0, crates: 0, percent: '0' },
])('packs $crates crates for $units of $capacity units', ({ units, capacity, crates, percent }) => {
  const { container } = render(
    <CargoBar label="Outbound cargo" units={units} capacity={capacity} />,
  )
  expect(container.querySelectorAll('[data-crate="packed"]')).toHaveLength(crates)
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', percent)
})
