import { apiRoutes } from '@beltwork/contracts'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiRequestError } from '../../api/errors'
import { AuthSessionContext } from '../../features/auth/authSessionContext'
import { expectNoAxeViolations } from '../../test/axe'
import { buildAuthSession } from '../../test/fixtures/authSession'
import { stubGoogleSignIn } from '../../test/fixtures/googleSignIn'
import { SaveAccountForm } from './SaveAccountForm'

function renderForm(session = buildAuthSession()) {
  const onSaved = vi.fn()
  const view = render(
    <AuthSessionContext.Provider value={session}>
      <SaveAccountForm onSaved={onSaved} />
    </AuthSessionContext.Provider>,
  )
  return { ...view, session, onSaved }
}

function fill(email: string, password: string, confirmation: string) {
  const type = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } })
  type('Email', email)
  type('Password', password)
  type('Confirm password', confirmation)
}

const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save my account' }))

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('SaveAccountForm', () => {
  it('saves the email and the password', async () => {
    const { container, session, onSaved } = renderForm()
    await expectNoAxeViolations(container)
    fill('ada@example.com', 'long enough', 'long enough')
    save()

    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce())
    expect(session.updateAccount).toHaveBeenCalledExactlyOnceWith({
      email: 'ada@example.com',
      password: 'long enough',
    })
    expect(screen.queryByText(/Google/)).not.toBeInTheDocument()
  })

  it('sends nothing while the two passwords differ', () => {
    const { session } = renderForm()
    fill('ada@example.com', 'long enough', 'long enoughh')
    save()

    expect(screen.getByRole('alert')).toHaveTextContent('The two passwords are not the same.')
    expect(session.updateAccount).not.toHaveBeenCalled()
  })

  it('says why the account was not saved', async () => {
    const { onSaved } = renderForm({
      ...buildAuthSession(),
      updateAccount: () =>
        Promise.reject(
          new ApiRequestError(apiRoutes.auth.accountSettings, 409, 'email_already_used'),
        ),
    })
    fill('ada@example.com', 'long enough', 'long enough')
    save()

    expect(await screen.findByRole('alert')).toHaveTextContent('Another account uses this email.')
    expect(onSaved).not.toHaveBeenCalled()
  })

  it('links a Google account, whose button stays in place while the player types', async () => {
    const google = stubGoogleSignIn()
    const { session, onSaved } = renderForm()
    await waitFor(() => expect(google.renderButton).toHaveBeenCalledOnce())
    fill('ada@example.com', 'long enough', 'long enough')
    expect(google.renderButton).toHaveBeenCalledOnce()

    act(() => google.signIn('id-token'))
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce())
    expect(session.linkCurrentAccountWithGoogle).toHaveBeenCalledExactlyOnceWith('id-token')
  })

  it('says why the Google account was not linked', async () => {
    const google = stubGoogleSignIn()
    const { onSaved } = renderForm({
      ...buildAuthSession(),
      linkCurrentAccountWithGoogle: () =>
        Promise.reject(
          new ApiRequestError(apiRoutes.auth.googleLink, 409, 'google_identity_in_use'),
        ),
    })
    await waitFor(() => expect(google.renderButton).toHaveBeenCalledOnce())
    act(() => google.signIn('id-token'))

    expect(await screen.findByRole('alert')).toHaveTextContent(/already linked to another player/)
    expect(onSaved).not.toHaveBeenCalled()
  })
})
