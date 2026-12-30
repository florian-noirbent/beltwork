import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { ChangedValue } from './ChangedValue'

it('flashes for each change, and not at first', () => {
  const { rerender } = render(<ChangedValue value={5}>5 cr</ChangedValue>)
  expect(screen.getByText('5 cr')).not.toHaveClass(/animate/)
  rerender(<ChangedValue value={6}>6 cr</ChangedValue>)
  expect(screen.getByText('6 cr')).toHaveClass('animate-value-flash-up')
  rerender(<ChangedValue value={4}>4 cr</ChangedValue>)
  expect(screen.getByText('4 cr')).toHaveClass('animate-value-flash-down')
})
