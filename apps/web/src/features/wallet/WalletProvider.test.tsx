import { apiRoutes } from '@beltwork/contracts'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { WalletBalance } from '../../components/station/WalletBalance'
import {
  buildMapSnapshotResponse,
  buildStationSnapshotResponse,
  requestErrorResponse,
  routeResponse,
} from '../../test/fixtures/apiResponses'
import { buildStationContextValue } from '../../test/fixtures/stationContext'
import { buildWalletResponse } from '../../test/fixtures/walletResponses'
import { StationContext } from '../station/stationContext'
import { StationProvider } from '../station/StationProvider'
import { useWallet } from './useWallet'
import { WalletProvider } from './WalletProvider'

/** The credits the header shows, read from its region. */
function creditsText() {
  return screen.getByRole('region', { name: 'Credits' }).textContent
}

/** A button that calls `refresh`, as the market page does after a commit. */
function RefreshButton() {
  const { refresh } = useWallet()
  return (
    <button type="button" onClick={refresh}>
      Refresh wallet
    </button>
  )
}

/** Renders the header balance under a wallet provider and a fixed station context. */
function renderWithStationContext(snapshotRefreshRevision: number) {
  const view = (revision: number) => (
    <MemoryRouter>
      <StationContext.Provider
        value={buildStationContextValue({ snapshotRefreshRevision: revision })}
      >
        <WalletProvider>
          <WalletBalance />
          <RefreshButton />
        </WalletProvider>
      </StationContext.Provider>
    </MemoryRouter>
  )
  const { rerender } = render(view(snapshotRefreshRevision))
  return { rerenderWithRevision: (revision: number) => rerender(view(revision)) }
}

/** Stubs `GET /v1/wallet` with answers given in order; the last one repeats. */
function stubWallet(...answers: (() => Response)[]) {
  let calls = 0
  return vi.spyOn(window, 'fetch').mockImplementation(async (input) => {
    if (!String(input).endsWith('/v1/wallet')) {
      throw new Error(`unexpected request ${String(input)}`)
    }
    const answer = answers[Math.min(calls, answers.length - 1)]
    calls += 1
    return answer()
  })
}

function walletAnswer(balance: number, inTransit: number) {
  return () =>
    routeResponse(
      apiRoutes.wallet.getWallet,
      200,
      buildWalletResponse({ balance_credits: balance, in_transit_credits: inTransit }),
    )
}

describe('WalletProvider', () => {
  it('loads the balances, and again when the station snapshots are reloaded', async () => {
    const fetchSpy = stubWallet(walletAnswer(1_000, 250), walletAnswer(1_250, 0))
    const { rerenderWithRevision } = renderWithStationContext(0)

    expect(creditsText()).toContain('Loading credits...')
    expect(await screen.findByText('1,000 cr')).toBeInTheDocument()
    expect(creditsText()).toContain('In transit 250 cr')

    rerenderWithRevision(1)

    expect(await screen.findByText('1,250 cr')).toBeInTheDocument()
    expect(creditsText()).toContain('In transit 0 cr')
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })

  it('loads the balances again on refresh', async () => {
    stubWallet(walletAnswer(1_000, 0), walletAnswer(400, 0))
    renderWithStationContext(0)
    await screen.findByText('1,000 cr')

    fireEvent.click(screen.getByRole('button', { name: 'Refresh wallet' }))

    expect(await screen.findByText('400 cr')).toBeInTheDocument()
  })

  it('says so for a player without a wallet', async () => {
    stubWallet(() => routeResponse(apiRoutes.wallet.getWallet, 404, { error: 'wallet_not_found' }))
    renderWithStationContext(0)

    expect(await screen.findByText('No wallet')).toBeInTheDocument()
  })

  it('shows a failed first load, and keeps the last balances when a later load fails', async () => {
    stubWallet(
      () => requestErrorResponse(500, { error: 'internal_error' }),
      walletAnswer(700, 0),
      () => requestErrorResponse(500, { error: 'internal_error' }),
    )
    const { rerenderWithRevision } = renderWithStationContext(0)

    expect(await screen.findByText('Credits unavailable')).toBeInTheDocument()
    rerenderWithRevision(1)
    expect(await screen.findByText('700 cr')).toBeInTheDocument()

    rerenderWithRevision(2)
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.getByText('700 cr')).toBeInTheDocument()
    expect(screen.queryByText('Credits unavailable')).toBeNull()
  })

  it('shows the credits a freighter releases at its arrival, at the station next change, without a reload', async () => {
    vi.useFakeTimers()
    const now = Date.parse('2026-12-16T12:00:00.000Z')
    vi.setSystemTime(now)
    // The arrival of a trip at its hub is the station's next change (`next_change_at`).
    const arriveAt = new Date(now + 5_000).toISOString()
    let arrived = false
    vi.spyOn(window, 'fetch').mockImplementation(async (input) => {
      const path = new URL(String(input)).pathname
      if (path === apiRoutes.station.getStation.path) {
        return routeResponse(
          apiRoutes.station.getStation,
          200,
          buildStationSnapshotResponse({ next_change_at: arrived ? null : arriveAt }),
        )
      }
      if (path === apiRoutes.map.getMap.path) {
        return routeResponse(apiRoutes.map.getMap, 200, buildMapSnapshotResponse())
      }
      if (path === apiRoutes.wallet.getWallet.path) {
        return arrived ? walletAnswer(1_897, 0)() : walletAnswer(1_000, 897)()
      }
      throw new Error(`unexpected request ${path}`)
    })

    render(
      <MemoryRouter>
        <StationProvider>
          <WalletProvider>
            <WalletBalance />
          </WalletProvider>
        </StationProvider>
      </MemoryRouter>,
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(creditsText()).toContain('Credits 1,000 cr')
    expect(creditsText()).toContain('In transit 897 cr')

    arrived = true
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000)
    })

    expect(creditsText()).toContain('Credits 1,897 cr')
    expect(creditsText()).toContain('In transit 0 cr')
  })
})
