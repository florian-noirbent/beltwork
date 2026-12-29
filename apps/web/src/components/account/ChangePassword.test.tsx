import { apiRoutes } from '@beltwork/contracts'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { ApiRequestError } from '../../api/errors'
import {
  AuthSessionContext,
  type AuthSessionContextValue,
} from '../../features/auth/authSessionContext'
import { expectNoAxeViolations } from '../../test/axe'
import { buildAuthSession } from '../../test/fixtures/authSession'
import { PopupQueueProvider } from '../popup/PopupQueueProvider'
import { ChangePassword } from './ChangePassword'

function renderButton(session: AuthSessionContextValue) {
  return render(
    <MemoryRouter>
      <AuthSessionContext.Provider value={session}>
        <PopupQueueProvider>
          <ChangePassword />
        </PopupQueueProvider>
      </AuthSessionContext.Provider>
    </MemoryRouter>,
  )
}

const local = () =>
  buildAuthSession({ authType: 'local', email: 'ada@example.com', hasPassword: true })
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } })

describe('ChangePassword', () => {
  it('changes the password after the current one, and says so', async () => {
    const session = local()
    const { baseElement } = renderButton(session)
    click('Change password')
    await expectNoAxeViolations(baseElement)
    type('Current password', 'old password')
    type('New password', 'new password')
    type('Confirm new password', 'new password')
    click('Save new password')

    expect(await screen.findByRole('status')).toHaveTextContent('Your password is changed.')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(session.updateAccount).toHaveBeenCalledExactlyOnceWith({
      email: 'ada@example.com',
      password: 'new password',
      current_password: 'old password',
    })
  })

  it('stays open when the passwords differ or the current one is wrong', async () => {
    const session = {
      ...local(),
      updateAccount: vi
        .fn()
        .mockRejectedValue(
          new ApiRequestError(apiRoutes.auth.accountSettings, 401, 'invalid_credentials'),
        ),
    }
    renderButton(session)
    click('Change password')
    type('Current password', 'wrong')
    type('New password', 'new password')
    type('Confirm new password', 'another password')
    click('Save new password')
    expect(screen.getByRole('alert')).toHaveTextContent('The two passwords are not the same.')
    expect(session.updateAccount).not.toHaveBeenCalled()

    type('Confirm new password', 'new password')
    click('Save new password')
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Your current password is not right.'),
    )
    expect(screen.getByRole('dialog', { name: 'Change your password' })).toBeInTheDocument()
  })

  it('sets the first password of a Google player without asking for one', async () => {
    const session = buildAuthSession({ authType: 'google', email: 'ada@example.com' })
    renderButton(session)
    click('Set a password')
    expect(screen.queryByLabelText('Current password')).not.toBeInTheDocument()
    type('New password', 'new password')
    type('Confirm new password', 'new password')
    click('Save new password')

    expect(await screen.findByRole('status')).toHaveTextContent('Your password is set.')
    expect(session.updateAccount).toHaveBeenCalledExactlyOnceWith({
      email: 'ada@example.com',
      password: 'new password',
    })
  })

  it.each(['', 'x7@privaterelay.appleid.com'])(
    'lets a player of Apple choose the email: "%s"',
    async (email) => {
      const session = buildAuthSession({ authType: 'apple', email })
      renderButton(session)
      click('Set a password')
      type('Email', 'ada@example.com')
      type('New password', 'new password')
      type('Confirm new password', 'new password')
      click('Save new password')

      expect(await screen.findByRole('status')).toHaveTextContent('Your password is set.')
      expect(session.updateAccount).toHaveBeenCalledExactlyOnceWith({
        email: 'ada@example.com',
        password: 'new password',
      })
    },
  )
})
