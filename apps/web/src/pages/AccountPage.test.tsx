import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { AuthSessionContext } from '../features/auth/AuthSessionProvider'
import type { Profile, SettingsForm } from '../types/app'
import { AccountPage } from './AccountPage'

type RenderAccountPageOptions = {
  disconnect?: () => Promise<boolean>
  profile?: Partial<Profile>
}

function renderAccountPage(options: RenderAccountPageOptions = {}) {
  const disconnect = options.disconnect ?? vi.fn(async () => true)

  function Harness() {
    const profile: Profile = {
      id: 'player-1',
      authType: 'guest',
      displayName: 'Steady Navigator 5311',
      email: '',
      googleLinked: true,
      googleLinkedEmail: 'pilot@example.com',
      selectedProfileImageId: 'player_commander_01',
      ...options.profile,
    }
    const [settingsForm, setSettingsForm] = useState<SettingsForm>({
      displayName: profile.displayName,
      email: profile.email,
      password: '',
      selectedProfileImageId: profile.selectedProfileImageId,
    })

    return (
      <AuthSessionContext.Provider
        value={{
          hasSession: true,
          isBootstrapping: false,
          profile,
          settingsForm,
          startNowAsGuest: async () => true,
          signIn: async () => true,
          signInWithGoogleToken: async () => true,
          saveSettings: async (event) => {
            event.preventDefault()
            return true
          },
          disconnect,
          linkCurrentAccountWithGoogle: async () => true,
          setSettingsDisplayName: (value) =>
            setSettingsForm((current) => ({ ...current, displayName: value })),
          setSettingsEmail: (value) => setSettingsForm((current) => ({ ...current, email: value })),
          setSettingsPassword: (value) =>
            setSettingsForm((current) => ({ ...current, password: value })),
          setSettingsSelectedProfileImageId: (value) =>
            setSettingsForm((current) => ({ ...current, selectedProfileImageId: value })),
        }}
      >
        <Routes>
          <Route path="/account" element={<AccountPage />} />
          <Route path="/login" element={<h1>Login destination</h1>} />
        </Routes>
      </AuthSessionContext.Provider>
    )
  }

  render(
    <MemoryRouter initialEntries={['/account']}>
      <Harness />
    </MemoryRouter>,
  )

  return { disconnect }
}

describe('AccountPage', () => {
  it('opens the commander picker from the selected icon and closes it on selection', () => {
    renderAccountPage()

    expect(screen.queryByRole('dialog', { name: /commander icon picker/i })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /toggle commander icon picker/i }))

    expect(screen.getByRole('dialog', { name: /commander icon picker/i })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /select commander icon/i })).toHaveLength(16)

    const targetIconButton = screen.getByRole('button', {
      name: /select commander icon player_commander_07/i,
    })

    fireEvent.click(targetIconButton)

    expect(screen.queryByRole('dialog', { name: /commander icon picker/i })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /toggle commander icon picker/i })).toContainHTML(
      'player_commander_07.png',
    )
  })

  it('disconnects from account settings and navigates to login', async () => {
    const disconnect = vi.fn(async () => true)
    renderAccountPage({ disconnect })

    fireEvent.click(screen.getByRole('button', { name: /disconnect/i }))

    await waitFor(() => expect(disconnect).toHaveBeenCalledTimes(1))
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: /login destination/i })).toBeInTheDocument(),
    )
  })
})
