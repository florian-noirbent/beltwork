import { apiRoutes, type AwaySummary } from '@beltwork/contracts'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { flyToGauge } from '../../features/effects/gainFlight'
import { StationContext } from '../../features/station/stationContext'
import { expectNoAxeViolations } from '../../test/axe'
import { requestErrorResponse, routeResponse } from '../../test/fixtures/apiResponses'
import { buildEmptyAwaySummary } from '../../test/fixtures/awaySummary'
import { CatalogTestProvider } from '../../test/fixtures/CatalogTestProvider'
import { buildStationContextValue } from '../../test/fixtures/stationContext'
import { PopupQueueProvider } from '../popup/PopupQueueProvider'
import { AWAY_SUMMARY_RETRY_MS, AwaySummaryDialog } from './AwaySummaryDialog'

vi.mock('../../features/effects/gainFlight', { spy: true })

/** The read answers `summary`, and the seen mark is recorded. */
function stubAwaySummary(summary: AwaySummary | null | 'error') {
  const seen: unknown[] = []
  vi.spyOn(window, 'fetch').mockImplementation(async (input, init) => {
    const path = new URL(String(input)).pathname
    if (path === '/v1/journal/away-summary') {
      return summary === 'error'
        ? requestErrorResponse(500, { error: 'internal_error' })
        : routeResponse(apiRoutes.journal.awaySummary, 200, { summary })
    }
    if (path === '/v1/journal/away-summary/seen') {
      seen.push(JSON.parse(String(init?.body)))
      return routeResponse(apiRoutes.journal.awaySummarySeen, 200, { cleared: true })
    }
    throw new Error(`unexpected request ${path}`)
  })
  return seen
}

function renderDialog() {
  return render(
    <MemoryRouter>
      <CatalogTestProvider>
        <StationContext.Provider value={buildStationContextValue()}>
          <PopupQueueProvider>
            <AwaySummaryDialog />
          </PopupQueueProvider>
        </StationContext.Provider>
      </CatalogTestProvider>
    </MemoryRouter>,
  )
}

describe('AwaySummaryDialog', () => {
  it('shows the waiting summary, and marks it seen when the player closes it', async () => {
    const seen = stubAwaySummary(
      buildEmptyAwaySummary({
        entry_count: 4,
        resources_mined: [{ resource_key: 'metals', amount: 120 }],
        hub_trips: { arrivals: 1, proceeds_credits: 420, goods_received: [] },
      }),
    )
    renderDialog()

    const dialog = await screen.findByRole('dialog', { name: 'While you were away' })
    expect(dialog).toHaveTextContent('You were away for 10h 00m.')
    expect(dialog).toHaveTextContent('Your station recorded 4 journal entries.')
    expect(screen.getByRole('region', { name: 'Mining' })).toHaveTextContent('120 Metals')
    expect(screen.getByRole('region', { name: 'Hub trips' })).toHaveTextContent(
      '1 freighter reached a hub: 420 cr of sales.',
    )
    expect(seen).toEqual([])

    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await waitFor(() => expect(seen).toEqual([{ since: '2026-12-20T22:00:00.000Z' }]))
    expect(vi.mocked(flyToGauge).mock.calls.map(([gauge]) => gauge)).toEqual(['storage', 'credits'])

    // A read that started before the close still answers with the summary.
    document.dispatchEvent(new Event('visibilitychange'))
    await waitFor(() => expect(vi.mocked(window.fetch)).toHaveBeenCalledTimes(3))
    await act(async () => undefined)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('reads the summary again when the player returns to a tab left open', async () => {
    stubAwaySummary(null)
    renderDialog()
    await waitFor(() => expect(window.fetch).toHaveBeenCalledTimes(1))

    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    expect(window.fetch).toHaveBeenCalledTimes(1)

    stubAwaySummary(
      buildEmptyAwaySummary({
        entry_count: 1,
        resources_mined: [{ resource_key: 'metals', amount: 10 }],
      }),
    )
    visibility.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    expect(await screen.findByRole('dialog', { name: 'While you were away' })).toBeInTheDocument()

    // The top bar showed these gains when it was read again.
    vi.mocked(flyToGauge).mockClear()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(flyToGauge).not.toHaveBeenCalled()
  })

  it('reads the summary again when the player uses a page that stayed on screen', async () => {
    const now = vi.spyOn(Date, 'now')
    const openedAtMs = Date.parse('2026-12-20T22:00:00.000Z')
    now.mockReturnValue(openedAtMs)
    stubAwaySummary(null)
    fireEvent.pointerMove(window)
    renderDialog()
    await waitFor(() => expect(window.fetch).toHaveBeenCalledTimes(1))

    fireEvent.pointerMove(window)
    expect(window.fetch).toHaveBeenCalledTimes(1)

    now.mockReturnValue(openedAtMs + 10 * 3_600_000)
    stubAwaySummary(buildEmptyAwaySummary({ entry_count: 1 }))
    fireEvent.pointerMove(window)
    expect(await screen.findByRole('dialog', { name: 'While you were away' })).toBeInTheDocument()
  })

  it('takes the focus, keeps Tab inside, closes on Escape and gives the focus back', async () => {
    stubAwaySummary(
      buildEmptyAwaySummary({
        entry_count: 1,
        resources_mined: [{ resource_key: 'metals', amount: 10 }],
      }),
    )
    const outside = document.createElement('button')
    outside.textContent = 'Outside'
    document.body.append(outside)
    outside.focus()
    const { baseElement } = renderDialog()

    const dialog = await screen.findByRole('dialog', { name: 'While you were away' })
    expect(dialog).toHaveFocus()
    await expectNoAxeViolations(baseElement)

    const journalLink = screen.getByRole('link', { name: 'Open the journal' })
    const closeButton = screen.getByRole('button', { name: 'Close' })
    closeButton.focus()
    fireEvent.keyDown(closeButton, { key: 'Tab' })
    expect(journalLink).toHaveFocus()
    fireEvent.keyDown(journalLink, { key: 'Tab', shiftKey: true })
    expect(closeButton).toHaveFocus()

    fireEvent.keyDown(closeButton, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(outside).toHaveFocus()
    outside.remove()
  })

  it('shows nothing and marks nothing when no summary waits', async () => {
    const seen = stubAwaySummary(null)
    renderDialog()

    await waitFor(() => expect(window.fetch).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(seen).toEqual([])
  })

  it('says that nothing finished, and what stands idle, after an absence without any event', async () => {
    const seen = stubAwaySummary(buildEmptyAwaySummary())
    renderDialog()

    const dialog = await screen.findByRole('dialog', { name: 'While you were away' })
    expect(dialog).toHaveTextContent(
      'You were away for 10h 00m. No trip, construction or batch finished.',
    )
    const idle = screen.getByRole('region', { name: 'Waiting for your orders' })
    expect(idle).toHaveTextContent('1 mining rig at home')

    fireEvent.click(screen.getByRole('link', { name: 'Open the map' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await waitFor(() => expect(seen).toEqual([{ since: '2026-12-20T22:00:00.000Z' }]))
  })

  it('shows the summary at the next return when it could not be marked seen', async () => {
    stubAwaySummary(buildEmptyAwaySummary())
    const answer = vi.mocked(window.fetch).getMockImplementation()!
    vi.mocked(window.fetch).mockImplementation(async (input, init) => {
      if (String(input).endsWith('/seen')) {
        throw new TypeError('offline')
      }
      return answer(input, init)
    })
    renderDialog()
    fireEvent.click(await screen.findByRole('button', { name: 'Close' }))
    await act(async () => undefined)

    document.dispatchEvent(new Event('visibilitychange'))
    expect(await screen.findByRole('dialog', { name: 'While you were away' })).toBeInTheDocument()
  })

  it('reads the summary once more when the first read fails', async () => {
    vi.useFakeTimers()
    stubAwaySummary('error')
    renderDialog()
    await act(() => vi.advanceTimersByTimeAsync(0))
    stubAwaySummary(buildEmptyAwaySummary())
    await act(() => vi.advanceTimersByTimeAsync(AWAY_SUMMARY_RETRY_MS))
    vi.useRealTimers()

    expect(screen.getByRole('dialog', { name: 'While you were away' })).toBeInTheDocument()
  })

  it('shows nothing when the summary cannot be read', async () => {
    const seen = stubAwaySummary('error')
    renderDialog()

    await waitFor(() => expect(window.fetch).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(seen).toEqual([])
  })
})
