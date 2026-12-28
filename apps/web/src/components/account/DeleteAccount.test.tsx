import { apiRoutes } from '@beltwork/contracts'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { ApiRequestError } from '../../api/errors'
import {
  AuthSessionContext,
  type AuthSessionContextValue,
} from '../../features/auth/authSessionContext'
import { expectNoAxeViolations } from '../../test/axe'
import { buildAuthSession } from '../../test/fixtures/authSession'
import { PopupQueueProvider } from '../popup/PopupQueueProvider'
import { DeleteAccount } from './DeleteAccount'

function renderSection(session: AuthSessionContextValue) {
  const view = render(
    <MemoryRouter initialEntries={['/account']}>
      <AuthSessionContext.Provider value={session}>
        <PopupQueueProvider>
          <Routes>
            <Route path="/account" element={<DeleteAccount />} />
            <Route path="/" element={<p>The landing page</p>} />
          </Routes>
        </PopupQueueProvider>
      </AuthSessionContext.Provider>
    </MemoryRouter>,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Delete account' }))
  return view
}

const confirm = () => fireEvent.click(screen.getByRole('button', { name: 'Delete for good' }))

function refusal(status: number, code: ConstructorParameters<typeof ApiRequestError>[2]) {
  return new ApiRequestError(apiRoutes.auth.deleteAccount, status, code)
}

describe('DeleteAccount', () => {
  it('says what is lost, and deletes a guest after a confirmation', async () => {
    const session = buildAuthSession()
    const { baseElement } = renderSection(session)
    expect(screen.getByText(/without a refund of the time left/)).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'Delete your account?' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Your password')).not.toBeInTheDocument()
    expect(session.deleteAccount).not.toHaveBeenCalled()
    await expectNoAxeViolations(baseElement)

    confirm()
    expect(await screen.findByText('The landing page')).toBeInTheDocument()
    expect(session.deleteAccount).toHaveBeenCalledExactlyOnceWith(undefined)
  })

  it('keeps the account when the player changes their mind', () => {
    const session = buildAuthSession()
    renderSection(session)
    fireEvent.click(screen.getByRole('button', { name: 'Keep my account' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(session.deleteAccount).not.toHaveBeenCalled()
  })

  it('asks a player with a password for it, and says when it is wrong', async () => {
    const session = {
      ...buildAuthSession({ authType: 'local' }),
      deleteAccount: vi.fn().mockRejectedValueOnce(refusal(401, 'invalid_credentials')),
    }
    const { baseElement } = renderSection(session)
    fireEvent.change(screen.getByLabelText('Your password'), { target: { value: 'wrong' } })
    confirm()

    expect(await screen.findByRole('alert')).toHaveTextContent('This password is not right.')
    await expectNoAxeViolations(baseElement)

    session.deleteAccount.mockResolvedValueOnce(undefined)
    fireEvent.change(screen.getByLabelText('Your password'), { target: { value: 'right' } })
    confirm()
    await waitFor(() => expect(session.deleteAccount).toHaveBeenLastCalledWith('right'))
    expect(await screen.findByText('The landing page')).toBeInTheDocument()
  })

  it('asks a Google player for a password only once the API does', async () => {
    renderSection({
      ...buildAuthSession({ authType: 'google' }),
      deleteAccount: () => Promise.reject(refusal(401, 'invalid_credentials')),
    })
    expect(screen.queryByLabelText('Your password')).not.toBeInTheDocument()
    confirm()

    expect(await screen.findByRole('alert')).toHaveTextContent('Enter your password to go on.')
    expect(screen.getByLabelText('Your password')).toBeInTheDocument()
  })

  it.each([
    { error: refusal(503, 'payments_unavailable'), reason: /nothing was deleted/ },
    { error: refusal(429, 'rate_limited'), reason: /too many attempts/i },
    { error: new TypeError('offline'), reason: /could not be deleted/ },
  ])('stays open and says why it failed: $reason', async ({ error, reason }) => {
    renderSection({ ...buildAuthSession(), deleteAccount: () => Promise.reject(error) })
    confirm()

    expect(await screen.findByRole('alert')).toHaveTextContent(reason)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})
