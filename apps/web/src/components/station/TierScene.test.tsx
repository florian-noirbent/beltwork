import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { AuthSessionContext } from '../../features/auth/authSessionContext'
import { StationContext } from '../../features/station/stationContext'
import { saveSeenTier } from '../../features/station/seenTier'
import { buildAuthSession } from '../../test/fixtures/authSession'
import { buildStationContextValue } from '../../test/fixtures/stationContext'
import { PopupQueueProvider } from '../popup/PopupQueueProvider'
import { TierScene } from './TierScene'

const session = buildAuthSession()
const NAMES = ['', 'Outpost', 'Settlement', 'Colony']

function scene(tier: number) {
  const playerStation = {
    id: 'station-1',
    x: 0,
    y: 0,
    course: null,
    tier: { tier, name: NAMES[tier], totalLevels: 1, minTotalLevels: 0, next: null },
  }
  return (
    <AuthSessionContext.Provider value={session}>
      <StationContext.Provider value={buildStationContextValue({ playerStation })}>
        <PopupQueueProvider>
          <TierScene />
        </PopupQueueProvider>
      </StationContext.Provider>
    </AuthSessionContext.Provider>
  )
}

beforeEach(() => localStorage.clear())

describe('TierScene', () => {
  it('names a new tier once, also one reached while the page was closed', () => {
    const { rerender, unmount } = render(scene(1))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    rerender(scene(2))
    expect(screen.getByRole('dialog', { name: 'Settlement' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    unmount()

    render(scene(3))
    expect(screen.getByRole('dialog', { name: 'Colony' })).toBeInTheDocument()
  })

  it('does not repeat what another tab has shown', () => {
    const { rerender } = render(scene(1))
    saveSeenTier(session.profile.id, 2)
    rerender(scene(2))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})
