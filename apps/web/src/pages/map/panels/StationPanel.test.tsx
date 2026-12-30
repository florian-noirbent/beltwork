import { apiRoutes, type StationProfileResponse } from '@beltwork/contracts'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { expectNoAxeViolations } from '../../../test/axe'
import { fixtureId, requestErrorResponse, routeResponse } from '../../../test/fixtures/apiResponses'
import { StationContext, type StationContextValue } from '../../../features/station/stationContext'
import {
  buildPlayerStation,
  buildStationContextValue,
  buildStationDrift,
} from '../../../test/fixtures/stationContext'
import type { MapStation } from '../../../types/app'
import { StationPanel } from './StationPanel'

const stationId = fixtureId(1)

function answer(overrides: Partial<StationProfileResponse> = {}): Response {
  return routeResponse(apiRoutes.map.getStationProfile, 200, {
    station_id: stationId,
    display_name: 'Pilot Ada',
    portrait: 7,
    standing: { rank: 12, net_worth_credits: 90_000 },
    is_online: true,
    last_seen_at: new Date().toISOString(),
    ...overrides,
  })
}

function renderPanel(change: Partial<MapStation> = {}, context: Partial<StationContextValue> = {}) {
  const station: MapStation = {
    id: stationId,
    name: 'Pilot Ada',
    x: 140,
    y: -25,
    course: null,
    arrivesAtMs: null,
    tier: 1,
    ...change,
  }
  return render(
    <MemoryRouter>
      <StationContext.Provider value={buildStationContextValue(context)}>
        <StationPanel station={station} />
      </StationContext.Provider>
    </MemoryRouter>,
  )
}

describe('StationPanel', () => {
  it("shows the commander's portrait, rank, net worth and presence, and links to the board", async () => {
    vi.spyOn(window, 'fetch').mockResolvedValue(answer())
    const { container } = renderPanel()

    expect(screen.getByRole('heading', { name: 'Pilot Ada' })).toBeInTheDocument()
    expect(await screen.findByText('Online')).toBeInTheDocument()
    expect(screen.getByText('#12')).toBeInTheDocument()
    expect(screen.getByText('90,000 cr')).toBeInTheDocument()
    expect(container.querySelector('img')?.getAttribute('src')).toMatch(/0?7\./)
    expect(screen.getByRole('link', { name: 'View on leaderboard' })).toHaveAttribute(
      'href',
      `/leaderboard?station=${stationId}`,
    )
    await expectNoAxeViolations(container)
  })

  it('shows when a player who is away was last online', async () => {
    const lastSeenAt = new Date(Date.now() - 3 * 3_600_000 - 60_000).toISOString()
    vi.spyOn(window, 'fetch').mockResolvedValue(
      answer({ is_online: false, last_seen_at: lastSeenAt }),
    )
    renderPanel()

    expect(await screen.findByText('Last online 3 h ago')).toBeInTheDocument()
  })

  it('has no leaderboard link for a player who is not on the board', async () => {
    vi.spyOn(window, 'fetch').mockResolvedValue(answer({ standing: null }))
    renderPanel()

    expect(await screen.findByText('Not on the leaderboard yet')).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('loads the commander again after a failure', async () => {
    vi.spyOn(window, 'fetch')
      .mockResolvedValueOnce(requestErrorResponse(500, { error: 'internal_error' }))
      .mockResolvedValueOnce(answer())
    renderPanel()

    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('Online')).toBeInTheDocument()
  })

  it('tells where a drifting station goes, and only the owner how to steer', () => {
    vi.spyOn(window, 'fetch').mockResolvedValue(answer())
    const course = { to: { x: 440, y: -25 }, speedUnitsPerHour: 4, startedAt: 0 }
    const { unmount } = renderPanel({ course, arrivesAtMs: Date.now() + 2 * 3_600_000 })
    expect(screen.getByText(/^Course to X: 440 \| Y: -25\. Parks in 2h/)).toBeInTheDocument()
    expect(screen.queryByText(/^Drag your station/)).not.toBeInTheDocument()
    unmount()

    renderPanel(
      { course: { ...course, startedAt: null } },
      { playerStation: buildPlayerStation({ id: stationId }), drift: buildStationDrift() },
    )
    expect(screen.getByText(/Waits for supplies to drift on\.$/)).toBeInTheDocument()
    expect(screen.getByText(/^Drag your station/)).toBeInTheDocument()
  })
})
