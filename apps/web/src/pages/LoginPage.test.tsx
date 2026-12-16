import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { expectNoAxeViolations } from '../test/axe'
import { LoginPage } from './LoginPage'

describe('LoginPage', () => {
  it('labels its fields, submits the form and starts a guest, with no axe violation', async () => {
    const onSignIn = vi.fn((event: { preventDefault: () => void }) => event.preventDefault())
    const onStartNow = vi.fn()
    const { container } = render(
      <LoginPage onSignIn={onSignIn} onStartNow={onStartNow} onGoogleSignIn={vi.fn()} />,
    )

    expect(screen.getByLabelText('Email')).toHaveAttribute('autocomplete', 'email')
    expect(screen.getByLabelText('Password')).toHaveAttribute('autocomplete', 'current-password')
    await expectNoAxeViolations(container)

    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(onSignIn).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Start now' }))
    expect(onStartNow).toHaveBeenCalledTimes(1)
  })
})
