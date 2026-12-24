import { apiRoutes, COMMANDER_PORTRAIT_COUNT } from '@beltwork/contracts'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import {
  AuthSessionContext,
  type AuthSessionContextValue,
} from '../features/auth/authSessionContext'
import { WalletContext } from '../features/wallet/walletContext'
import { expectNoAxeViolations } from '../test/axe'
import { routeResponse } from '../test/fixtures/apiResponses'
import { buildWalletContextValue } from '../test/fixtures/walletContext'
import { buildWalletEntriesResponse, buildWalletEntry } from '../test/fixtures/walletResponses'
import { AccountPage } from './AccountPage'

function renderPage(session: AuthSessionContextValue) {
  return render(
    <MemoryRouter>
      <AuthSessionContext.Provider value={session}>
        <WalletContext.Provider value={buildWalletContextValue()}>
          <AccountPage />
        </WalletContext.Provider>
      </AuthSessionContext.Provider>
    </MemoryRouter>,
  )
}

function mockLedger() {
  vi.spyOn(window, 'fetch').mockResolvedValue(
    routeResponse(
      apiRoutes.wallet.listEntries,
      200,
      buildWalletEntriesResponse({ entries: [buildWalletEntry({ id: 1 })], next_cursor: null }),
    ),
  )
}

function buildAuthSession(): AuthSessionContextValue {
  return {
    hasSession: true,
    isBootstrapping: false,
    profile: {
      id: 'player-1',
      authType: 'guest',
      displayName: 'Pilot Ada',
      email: '',
      googleLinked: false,
      googleLinkedEmail: '',
      portrait: 3,
    },
    settingsForm: { displayName: 'Pilot Ada', email: '', password: '', portrait: 3 },
    startNowAsGuest: vi.fn(async () => true),
    signIn: vi.fn(async () => true),
    signInWithGoogleToken: vi.fn(async () => true),
    saveSettings: vi.fn(async () => true),
    disconnect: vi.fn(async () => true),
    linkCurrentAccountWithGoogle: vi.fn(async () => true),
    setSettingsDisplayName: vi.fn(),
    setSettingsEmail: vi.fn(),
    setSettingsPassword: vi.fn(),
    setSettingsPortrait: vi.fn(),
  }
}

describe('AccountPage', () => {
  it('labels every settings field, and has no axe violation with the ledger loaded', async () => {
    mockLedger()
    const { container } = renderPage(buildAuthSession())

    expect(await screen.findByRole('list', { name: 'Ledger entries' })).toBeInTheDocument()
    expect(screen.getByLabelText('Display name')).toHaveValue('Pilot Ada')
    expect(screen.getByLabelText('Email')).toBeInTheDocument()
    expect(screen.getByLabelText('Password')).toHaveAccessibleDescription(/characters/)
    expect(screen.getByRole('radio', { name: 'Portrait 3' })).toBeChecked()
    await expectNoAxeViolations(container)
  })

  it('picks a commander portrait among all of them', async () => {
    mockLedger()
    const session = buildAuthSession()
    renderPage(session)

    const group = screen.getByRole('group', { name: 'Commander portrait' })
    expect(group.querySelectorAll('input[type="radio"]')).toHaveLength(COMMANDER_PORTRAIT_COUNT)
    fireEvent.click(screen.getByRole('radio', { name: 'Portrait 7' }))
    expect(session.setSettingsPortrait).toHaveBeenCalledWith(7)
  })

  it('disconnects from the account page', async () => {
    mockLedger()
    const session = buildAuthSession()
    renderPage(session)

    expect(screen.getByText(/deletes its progress/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }))
    expect(session.disconnect).toHaveBeenCalledTimes(1)
  })
})
