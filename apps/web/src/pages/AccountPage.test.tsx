import { apiRoutes } from '@beltwork/contracts'
import { render, screen } from '@testing-library/react'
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
    },
    settingsForm: { displayName: 'Pilot Ada', email: '', password: '' },
    lastUpdatedAt: new Date('2026-12-16T12:00:00.000Z'),
    startNowAsGuest: vi.fn(async () => true),
    signIn: vi.fn(async () => true),
    signInWithGoogleToken: vi.fn(async () => true),
    saveSettings: vi.fn(async () => true),
    disconnect: vi.fn(async () => true),
    linkCurrentAccountWithGoogle: vi.fn(async () => true),
    refreshLastUpdatedAt: vi.fn(),
    setSettingsDisplayName: vi.fn(),
    setSettingsEmail: vi.fn(),
    setSettingsPassword: vi.fn(),
  }
}

describe('AccountPage', () => {
  it('labels every settings field, and has no axe violation with the ledger loaded', async () => {
    vi.spyOn(window, 'fetch').mockResolvedValue(
      routeResponse(
        apiRoutes.wallet.listEntries,
        200,
        buildWalletEntriesResponse({ entries: [buildWalletEntry({ id: 1 })], next_cursor: null }),
      ),
    )
    const { container } = render(
      <AuthSessionContext.Provider value={buildAuthSession()}>
        <WalletContext.Provider value={buildWalletContextValue()}>
          <AccountPage />
        </WalletContext.Provider>
      </AuthSessionContext.Provider>,
    )

    expect(await screen.findByRole('list', { name: 'Ledger entries' })).toBeInTheDocument()
    expect(screen.getByLabelText('Display name')).toHaveValue('Pilot Ada')
    expect(screen.getByLabelText('Email')).toBeInTheDocument()
    expect(screen.getByLabelText('Password')).toHaveAccessibleDescription(/characters/)
    await expectNoAxeViolations(container)
  })
})
