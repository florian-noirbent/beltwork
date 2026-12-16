import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { expectNoAxeViolations } from '../../test/axe'
import { EmptyState, ErrorState, LoadingState } from './StateMessages'

describe('StateMessages', () => {
  it('announces a load politely, as a status', async () => {
    const { container } = render(<LoadingState>Loading the market...</LoadingState>)

    expect(screen.getByRole('status')).toHaveTextContent('Loading the market...')
    expect(screen.getByRole('status')).toHaveClass('text-sm')
    await expectNoAxeViolations(container)
  })

  it('shows an empty list as plain text, with no live region', () => {
    render(<EmptyState size="xs">No trip yet.</EmptyState>)

    expect(screen.getByText('No trip yet.')).toHaveClass('text-xs')
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('announces a failure as an alert, with a retry button that tries again', async () => {
    const onRetry = vi.fn()
    const { container } = render(
      <ErrorState message="The market could not be loaded." onRetry={onRetry} />,
    )

    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('The market could not be loaded.')
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
    await expectNoAxeViolations(container)
  })

  it('names the retry button as asked, and shows none without a retry action', () => {
    const { rerender } = render(
      <ErrorState message="Failed." onRetry={() => undefined} retryLabel="Reload" />,
    )
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument()

    rerender(<ErrorState message="Failed." />)
    expect(screen.getByRole('alert')).toHaveTextContent('Failed.')
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
})
