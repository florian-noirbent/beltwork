import { apiRoutes } from '@beltwork/contracts'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { ApiRequestError } from '../api/errors'
import { expectNoAxeViolations } from '../test/axe'
import { LoginPage } from './LoginPage'

function renderPage({
  onSignIn = async () => undefined,
  onStartNow = async () => undefined,
}: { onSignIn?: () => Promise<void>; onStartNow?: () => Promise<void> } = {}) {
  return render(
    <MemoryRouter>
      <LoginPage
        onSignIn={onSignIn}
        onStartNow={onStartNow}
        onGoogleSignIn={vi.fn()}
        onAppleSignIn={vi.fn()}
      />
    </MemoryRouter>,
  )
}

function signIn() {
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'pilot@example.com' } })
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'my-password' } })
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
}

describe('LoginPage', () => {
  it('labels its fields, submits the form and starts a guest, with no axe violation', async () => {
    const onSignIn = vi.fn(async () => undefined)
    const onStartNow = vi.fn(async () => undefined)
    const { container } = renderPage({ onSignIn, onStartNow })

    expect(screen.getByLabelText('Email')).toHaveAttribute('autocomplete', 'email')
    expect(screen.getByLabelText('Password')).toHaveAttribute('autocomplete', 'current-password')
    await expectNoAxeViolations(container)

    signIn()
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeEnabled()
    expect(onSignIn).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Start now' }))
    expect(await screen.findByRole('button', { name: 'Start now' })).toBeEnabled()
    expect(onStartNow).toHaveBeenCalledTimes(1)
  })

  it('links to the password reset and to what a new player accepts', () => {
    renderPage()

    expect(screen.getByRole('link', { name: 'Forgot your password?' })).toHaveAttribute(
      'href',
      '/forgot-password',
    )
    expect(screen.getByRole('link', { name: 'terms' })).toHaveAttribute('href', '/legal/terms')
    expect(screen.getByRole('link', { name: 'privacy policy' })).toHaveAttribute(
      'href',
      '/legal/privacy',
    )
  })

  it.each([
    {
      error: new ApiRequestError(apiRoutes.auth.login, 401, 'invalid_credentials'),
      reason: /email or the password is not right/i,
    },
    {
      error: new ApiRequestError(apiRoutes.auth.login, 429, 'rate_limited'),
      reason: /too many attempts/i,
    },
    { error: new TypeError('offline'), reason: /could not be signed in/i },
  ])('says why the sign-in failed: $reason', async ({ error, reason }) => {
    renderPage({ onSignIn: () => Promise.reject(error) })
    signIn()

    expect(await screen.findByRole('alert')).toHaveTextContent(reason)
    expect(screen.getByLabelText('Email')).toHaveValue('pilot@example.com')
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled()
  })

  it('says when no station could be created', async () => {
    renderPage({ onStartNow: () => Promise.reject(new TypeError('offline')) })
    fireEvent.click(screen.getByRole('button', { name: 'Start now' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/could not be created/i)
  })
})
