import { apiRoutes } from '@beltwork/contracts'
import { describe, expect, it, vi } from 'vitest'
import { ApiRequestError } from '../../api/errors'
import { requestErrorResponse, routeResponse } from '../../test/fixtures/apiResponses'
import {
  buildWalletEntriesResponse,
  buildWalletEntry,
  buildWalletResponse,
} from '../../test/fixtures/walletResponses'
import { fetchWallet, fetchWalletEntries } from './api'

describe('wallet api', () => {
  it('maps the balances', async () => {
    vi.spyOn(window, 'fetch').mockResolvedValue(
      routeResponse(
        apiRoutes.wallet.getWallet,
        200,
        buildWalletResponse({ balance_credits: 1_200, in_transit_credits: 300 }),
      ),
    )

    await expect(fetchWallet()).resolves.toEqual({ balanceCredits: 1_200, inTransitCredits: 300 })
  })

  it('gives no wallet for a player created before the ledger', async () => {
    vi.spyOn(window, 'fetch').mockResolvedValue(
      routeResponse(apiRoutes.wallet.getWallet, 404, { error: 'wallet_not_found' }),
    )

    await expect(fetchWallet()).resolves.toBeNull()
  })

  it('throws any other failure', async () => {
    vi.spyOn(window, 'fetch').mockResolvedValue(
      requestErrorResponse(500, { error: 'internal_error' }),
    )

    await expect(fetchWallet()).rejects.toBeInstanceOf(ApiRequestError)
  })

  it('loads the first page without a cursor and a later page with one, and maps the entries', async () => {
    const fetchSpy = vi.spyOn(window, 'fetch').mockImplementation(async () =>
      routeResponse(
        apiRoutes.wallet.listEntries,
        200,
        buildWalletEntriesResponse({
          entries: [
            buildWalletEntry({
              id: 7,
              account: 'transit',
              kind: 'hub_sale',
              tag: 'transfer',
              amount_credits: 945,
            }),
          ],
          next_cursor: 'cursor-2',
        }),
      ),
    )

    const first = await fetchWalletEntries()
    await fetchWalletEntries('cursor-2')

    expect(fetchSpy.mock.calls[0]?.[0]).toBe('http://localhost:3000/v1/wallet/entries')
    expect(fetchSpy.mock.calls[1]?.[0]).toBe(
      'http://localhost:3000/v1/wallet/entries?cursor=cursor-2',
    )
    expect(first).toEqual({
      entries: [
        {
          id: 7,
          transactionId: buildWalletEntry().transaction_id,
          account: 'transit',
          kind: 'hub_sale',
          amountCredits: 945,
          effectiveAtMs: Date.parse('2026-12-16T11:00:00.000Z'),
        },
      ],
      nextCursor: 'cursor-2',
    })
  })

  it('gives no ledger page for a player created before the ledger', async () => {
    vi.spyOn(window, 'fetch').mockResolvedValue(
      routeResponse(apiRoutes.wallet.listEntries, 404, { error: 'wallet_not_found' }),
    )

    await expect(fetchWalletEntries()).resolves.toBeNull()
  })
})
