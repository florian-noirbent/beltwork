import { apiRoutes, COMMANDER_PORTRAIT_COUNT } from '@beltwork/contracts'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { ApiRequestError } from '../api/errors'
import { PopupQueueProvider } from '../components/popup/PopupQueueProvider'
import {
  AuthSessionContext,
  type AuthSessionContextValue,
} from '../features/auth/authSessionContext'
import { WorldChatContext, type WorldChatFeed } from '../features/chat/worldChatContext'
import { expectNoAxeViolations } from '../test/axe'
import { buildAuthSession } from '../test/fixtures/authSession'
import { AccountPage } from './AccountPage'

const chat: WorldChatFeed = {
  status: 'ready',
  messages: [],
  hasOlder: false,
  firstLoadedId: 0,
  blockedPlayers: [],
  refresh: () => undefined,
  loadOlder: () => Promise.resolve(),
  send: () => Promise.resolve(),
  block: () => Promise.resolve(),
  unblock: () => Promise.resolve(),
}

function renderPage(session: AuthSessionContextValue, chatFields: Partial<WorldChatFeed> = {}) {
  return render(
    <MemoryRouter>
      <AuthSessionContext.Provider value={session}>
        <PopupQueueProvider>
          <WorldChatContext.Provider value={{ ...chat, ...chatFields }}>
            <AccountPage />
          </WorldChatContext.Provider>
        </PopupQueueProvider>
      </AuthSessionContext.Provider>
    </MemoryRouter>,
  )
}

const LOCAL = { authType: 'local', email: 'ada@example.com', hasPassword: true } as const

const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save settings' }))

describe('AccountPage', () => {
  it('labels every settings field, and has no axe violation', async () => {
    const { container } = renderPage(buildAuthSession(LOCAL))

    expect(screen.getByLabelText('Display name')).toHaveValue('Pilot Ada')
    expect(screen.getByLabelText('Email')).toHaveValue('ada@example.com')
    expect(screen.queryByLabelText('Current password')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Change password' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Portrait 3' })).toBeChecked()
    await expectNoAxeViolations(container)
  })

  it('saves the name and a commander portrait among all of them, and says so', async () => {
    const session = buildAuthSession(LOCAL)
    renderPage(session)

    const group = screen.getByRole('group', { name: 'Commander portrait' })
    expect(group.querySelectorAll('input[type="radio"]')).toHaveLength(COMMANDER_PORTRAIT_COUNT)
    fireEvent.click(screen.getByRole('radio', { name: 'Portrait 7' }))
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'Ada' } })
    save()

    expect(await screen.findByRole('status')).toHaveTextContent('Your settings are saved.')
    expect(session.updateAccount).toHaveBeenCalledExactlyOnceWith({
      display_name: 'Ada',
      portrait: 7,
    })
    fireEvent.click(screen.getByRole('radio', { name: 'Portrait 8' }))
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('asks for the current password before a new email, and explains a refusal', async () => {
    const session = {
      ...buildAuthSession(LOCAL),
      updateAccount: vi
        .fn()
        .mockRejectedValue(
          new ApiRequestError(apiRoutes.auth.accountSettings, 401, 'invalid_credentials'),
        ),
    }
    renderPage(session)
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'new@example.com' } })
    fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'my secret' } })
    save()

    expect(await screen.findByRole('alert')).toHaveTextContent('Your current password is not right')
    expect(session.updateAccount).toHaveBeenCalledExactlyOnceWith({
      display_name: 'Pilot Ada',
      portrait: 3,
      email: 'new@example.com',
      password: 'my secret',
      current_password: 'my secret',
    })
  })

  it('saves the account of a guest, and says so', async () => {
    const session = buildAuthSession()
    const { container } = renderPage(session)
    await expectNoAxeViolations(container)
    expect(screen.queryByRole('button', { name: /password/ })).not.toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ada@example.com' } })
    for (const label of ['Password', 'Confirm password']) {
      fireEvent.change(screen.getByLabelText(label), { target: { value: 'long enough' } })
    }
    fireEvent.click(screen.getByRole('button', { name: 'Save my account' }))

    expect(await screen.findByRole('status')).toHaveTextContent('Your account is saved.')
  })

  it('disconnects from the account page', async () => {
    const session = buildAuthSession()
    renderPage(session)

    expect(screen.getByText(/deletes its progress/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }))
    expect(session.disconnect).toHaveBeenCalledTimes(1)
  })

  it('offers to delete the account, and links to the site', () => {
    renderPage(buildAuthSession())

    expect(screen.getByRole('button', { name: 'Delete account' })).toBeInTheDocument()
    const links = within(screen.getByRole('navigation', { name: 'About this game' }))
    expect(links.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      '/help',
      '/contact',
      '/legal/notice',
      '/about',
    ])
  })

  it('lists the blocked players, and says when one could not be unblocked', async () => {
    const unblock = vi.fn(() => Promise.reject(new Error('offline')))
    const blockedPlayers = [{ player_id: 'p1', display_name: 'Bold Miner 7' }]
    renderPage(buildAuthSession(LOCAL), { blockedPlayers, unblock })

    const section = within(screen.getByRole('region', { name: 'Blocked players' }))
    expect(section.getByText('Bold Miner 7')).toBeVisible()
    fireEvent.click(section.getByRole('button', { name: 'Unblock Bold Miner 7' }))
    expect(await section.findByRole('alert')).toHaveTextContent('could not be unblocked')
    expect(unblock).toHaveBeenCalledExactlyOnceWith('p1')
  })
})
