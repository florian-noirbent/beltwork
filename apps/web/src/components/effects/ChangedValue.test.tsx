import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { ChangedValue } from './ChangedValue'

it('flashes for a change, not at first and not again during a flash', () => {
  const { rerender } = render(<ChangedValue value={5}>5 cr</ChangedValue>)
  expect(screen.getByText('5 cr')).not.toHaveClass(/animate/)
  rerender(<ChangedValue value={6}>6 cr</ChangedValue>)
  expect(screen.getByText('6 cr')).toHaveClass('animate-value-flash-up')
  rerender(<ChangedValue value={5}>5 cr</ChangedValue>)
  expect(screen.getByText('5 cr')).toHaveClass('animate-value-flash-up')
  // The name React listens to in jsdom, which has no `AnimationEvent`.
  fireEvent(screen.getByText('5 cr'), new Event('webkitAnimationEnd', { bubbles: true }))
  expect(screen.getByText('5 cr')).not.toHaveClass(/animate/)
  rerender(<ChangedValue value={4}>4 cr</ChangedValue>)
  expect(screen.getByText('4 cr')).toHaveClass('animate-value-flash-down')
})
