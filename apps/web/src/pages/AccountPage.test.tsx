import { COMMANDER_PORTRAIT_COUNT } from '@beltwork/contracts'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import {
  AuthSessionContext,
  type AuthSessionContextValue,
} from '../features/auth/authSessionContext'
import { expectNoAxeViolations } from '../test/axe'
import { buildAuthSession } from '../test/fixtures/authSession'
import { AccountPage } from './AccountPage'

function renderPage(session: AuthSessionContextValue) {
  return render(
    <MemoryRouter>
      <AuthSessionContext.Provider value={session}>
        <AccountPage />
      </AuthSessionContext.Provider>
    </MemoryRouter>,
  )
}

describe('AccountPage', () => {
  it('labels every settings field, and has no axe violation', async () => {
    const { container } = renderPage(buildAuthSession())

    expect(screen.getByLabelText('Display name')).toHaveValue('Pilot Ada')
    expect(screen.getByLabelText('Email')).toBeInTheDocument()
    expect(screen.getByLabelText('Password')).toHaveAccessibleDescription(/characters/)
    expect(screen.getByRole('radio', { name: 'Portrait 3' })).toBeChecked()
    await expectNoAxeViolations(container)
  })

  it('picks a commander portrait among all of them', async () => {
    const session = buildAuthSession()
    renderPage(session)

    const group = screen.getByRole('group', { name: 'Commander portrait' })
    expect(group.querySelectorAll('input[type="radio"]')).toHaveLength(COMMANDER_PORTRAIT_COUNT)
    fireEvent.click(screen.getByRole('radio', { name: 'Portrait 7' }))
    expect(session.setSettingsPortrait).toHaveBeenCalledWith(7)
  })

  it('disconnects from the account page', async () => {
    const session = buildAuthSession()
    renderPage(session)

    expect(screen.getByText(/deletes its progress/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }))
    expect(session.disconnect).toHaveBeenCalledTimes(1)
  })
})
