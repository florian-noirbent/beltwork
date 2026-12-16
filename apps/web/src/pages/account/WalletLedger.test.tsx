import { apiRoutes } from '@beltwork/contracts'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { WalletContext, type WalletContextValue } from '../../features/wallet/walletContext'
import { requestErrorResponse, routeResponse } from '../../test/fixtures/apiResponses'
import { buildWalletContextValue } from '../../test/fixtures/walletContext'
import { buildWalletEntriesResponse, buildWalletEntry } from '../../test/fixtures/walletResponses'
import { WalletLedger } from './WalletLedger'

const sale = buildWalletEntry({
  id: 3,
  account: 'transit',
  kind: 'hub_sale',
  tag: 'transfer',
  amount_credits: 945,
  effective_at: '2026-12-16T12:00:00.000Z',
})
const commission = buildWalletEntry({
  id: 4,
  account: 'transit',
  kind: 'commission',
  tag: 'sink',
  amount_credits: -48,
  effective_at: '2026-12-16T12:00:00.000Z',
})
const release = buildWalletEntry({
  id: 5,
  account: 'wallet',
  kind: 'transit_release',
  tag: 'transfer',
  amount_credits: 897,
  effective_at: '2026-12-16T12:05:00.000Z',
})

/** Stubs `GET /v1/wallet/entries` with answers given in order; the last one repeats. */
function stubEntries(...answers: (() => Response)[]) {
  let calls = 0
  return vi.spyOn(window, 'fetch').mockImplementation(async () => {
    const answer = answers[Math.min(calls, answers.length - 1)]
    calls += 1
    return answer()
  })
}

function page(entries: ReturnType<typeof buildWalletEntry>[], nextCursor: string | null = null) {
  return () =>
    routeResponse(
      apiRoutes.wallet.listEntries,
      200,
      buildWalletEntriesResponse({ entries, next_cursor: nextCursor }),
    )
}

function renderLedger(wallet: Partial<WalletContextValue> = {}) {
  const view = (value: WalletContextValue) => (
    <WalletContext.Provider value={value}>
      <WalletLedger />
    </WalletContext.Provider>
  )
  const { rerender } = render(view(buildWalletContextValue(wallet)))
  return {
    rerenderWith: (next: Partial<WalletContextValue>) =>
      rerender(view(buildWalletContextValue(next))),
  }
}

describe('WalletLedger', () => {
  it('shows the balances and the entries, newest first, with their kind, account and sign', async () => {
    stubEntries(page([release, commission, sale]))
    renderLedger({ wallet: { balanceCredits: 5_897, inTransitCredits: 0 } })

    const section = screen.getByRole('region', { name: 'Wallet' })
    expect(section).toHaveTextContent('Balance5,897 cr')
    expect(section).toHaveTextContent('In transit0 cr')
    expect(screen.getByText('Loading the ledger...')).toBeInTheDocument()

    const entries = within(
      await screen.findByRole('list', { name: 'Ledger entries' }),
    ).getAllByRole('listitem')
    expect(entries).toHaveLength(3)
    expect(entries[0]).toHaveTextContent('Freighter arrived: credits released Wallet+897 cr')
    expect(entries[1]).toHaveTextContent('Trade Dock commission In transit-48 cr')
    expect(entries[2]).toHaveTextContent('Sale at a hub In transit+945 cr')
  })

  it('loads older entries a page at a time', async () => {
    const fetchSpy = stubEntries(page([release], 'cursor-2'), page([sale]))
    renderLedger()

    await screen.findByText('Freighter arrived: credits released')
    fireEvent.click(screen.getByRole('button', { name: 'Load older entries' }))

    expect(await screen.findByText('Sale at a hub')).toBeInTheDocument()
    expect(screen.getByText('Freighter arrived: credits released')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Load older entries' })).toBeNull()
    expect(String(fetchSpy.mock.calls[1]?.[0])).toContain('cursor=cursor-2')
  })

  it('says so when an older page fails, and keeps the entries', async () => {
    stubEntries(page([release], 'cursor-2'), () =>
      requestErrorResponse(500, { error: 'internal_error' }),
    )
    renderLedger()

    await screen.findByText('Freighter arrived: credits released')
    fireEvent.click(screen.getByRole('button', { name: 'Load older entries' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The next entries could not be loaded.',
    )
    expect(screen.getByText('Freighter arrived: credits released')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Load older entries' })).toBeEnabled()
  })

  it('loads the first page again when the balances change, so a new entry shows at the top', async () => {
    const fetchSpy = stubEntries(page([commission, sale]), page([release, commission, sale]))
    const { rerenderWith } = renderLedger({
      wallet: { balanceCredits: 5_000, inTransitCredits: 897 },
    })
    await screen.findByText('Sale at a hub')

    // The same balances load nothing.
    rerenderWith({ wallet: { balanceCredits: 5_000, inTransitCredits: 897 } })
    expect(fetchSpy).toHaveBeenCalledTimes(1)

    rerenderWith({ wallet: { balanceCredits: 5_897, inTransitCredits: 0 } })

    expect(await screen.findByText('Freighter arrived: credits released')).toBeInTheDocument()
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })

  it('has empty, no-wallet and error states', async () => {
    stubEntries(page([]))
    const first = render(
      <WalletContext.Provider value={buildWalletContextValue()}>
        <WalletLedger />
      </WalletContext.Provider>,
    )
    expect(await screen.findByText('No ledger entry yet.')).toBeInTheDocument()
    first.unmount()

    stubEntries(() =>
      routeResponse(apiRoutes.wallet.listEntries, 404, { error: 'wallet_not_found' }),
    )
    const second = render(
      <WalletContext.Provider value={buildWalletContextValue({ wallet: null })}>
        <WalletLedger />
      </WalletContext.Provider>,
    )
    expect(await screen.findByText('Your account has no wallet.')).toBeInTheDocument()
    second.unmount()

    stubEntries(() => requestErrorResponse(500, { error: 'internal_error' }))
    renderLedger()
    expect(await screen.findByRole('alert')).toHaveTextContent('The ledger could not be loaded.')
  })

  it('loads the ledger again on retry after a failed first page', async () => {
    stubEntries(() => requestErrorResponse(500, { error: 'internal_error' }), page([release]))
    renderLedger()

    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }))

    expect(await screen.findByText('Freighter arrived: credits released')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('loads no older page while the first page loads again, so no entry is skipped', async () => {
    let answerReload: (response: Response) => void = () => {}
    const fetchSpy = vi
      .spyOn(window, 'fetch')
      .mockImplementationOnce(async () => page([commission, sale], 'cursor-2')())
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            answerReload = resolve
          }),
      )
      .mockImplementation(async () => page([])())
    const { rerenderWith } = renderLedger({
      wallet: { balanceCredits: 5_000, inTransitCredits: 897 },
    })
    await screen.findByText('Sale at a hub')

    // The balances change: the first page loads again, and the player asks for older entries
    // with the cursor of the old first page before it answers.
    rerenderWith({ wallet: { balanceCredits: 5_897, inTransitCredits: 0 } })
    fireEvent.click(screen.getByRole('button', { name: 'Load older entries' }))
    expect(fetchSpy).toHaveBeenCalledTimes(2)

    await act(async () => {
      answerReload(page([release, commission], 'cursor-3')())
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Load older entries' }))

    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(3))
    expect(String(fetchSpy.mock.calls[2]?.[0])).toContain('cursor=cursor-3')
  })
})
