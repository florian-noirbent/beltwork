import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { expectNoAxeViolations } from '../test/axe'
import { requestErrorResponse } from '../test/fixtures/apiResponses'
import { renderInShop, stubShopApi } from '../test/fixtures/shopHarness'
import { buildDailyGift, buildShopDeal, buildShopVip } from '../test/fixtures/shopResponses'
import { StorePage } from './StorePage'

const PAID_UNTIL = '2027-01-28T12:00:00.000Z'

function renderPage() {
  return renderInShop(<StorePage />, { path: '/store' })
}

/** The amount counts up when the pod opens. */
const AMOUNT_COUNTED = { timeout: 3_000 }

describe('StorePage', () => {
  it('shows the VIP offer and the deals, and starts the time limit of a new deal', async () => {
    const api = stubShopApi({ deals: [buildShopDeal()] })
    const { container } = renderPage()

    const vip = await screen.findByRole('region', { name: 'VIP' })
    expect(vip).toHaveTextContent('$5.00 per month')
    const perks = within(vip).getByRole('list', { name: 'What VIP gives' })
    expect(
      within(perks)
        .getAllByRole('listitem')
        .map((perk) => perk.textContent),
    ).toEqual(['Queue buildings', 'Fly faster'])
    const deal = screen.getByRole('region', { name: 'Starter pack' })
    expect(deal).toHaveTextContent('$3.00')
    expect(deal).toHaveTextContent('200 Water Ice')
    expect(await screen.findByText(/^Ends in /)).toBeInTheDocument()
    expect(api.requests.filter((request) => request.endsWith('/show'))).toHaveLength(1)
    await expectNoAxeViolations(container)
  })

  it('opens the daily gift, also while nothing is sold', async () => {
    stubShopApi({ enabled: false, vip: null, daily_gift: buildDailyGift({ is_first: false }) })
    const { container } = renderPage()

    const card = await screen.findByRole('region', { name: 'Daily gift' })
    expect(card).toHaveTextContent('1,000 cr to 2,000 cr, or a raw material worth as much')
    expect(screen.queryByRole('region', { name: 'Deals' })).not.toBeInTheDocument()
    fireEvent.click(within(card).getByRole('button', { name: 'Open the gift' }))
    expect(
      await within(card).findByText('14 Water Ice', undefined, AMOUNT_COUNTED),
    ).toBeInTheDocument()
    expect(card).toHaveTextContent(/Next gift in/)
    expect(within(card).queryByRole('button')).not.toBeInTheDocument()
    await expectNoAxeViolations(container)
  })

  describe('at the reset of the daily gift', () => {
    const HOUR_MS = 3_600_000

    async function renderTakenGift() {
      const api = stubShopApi({
        daily_gift: buildDailyGift({
          is_first: false,
          resets_at: new Date(Date.now() + HOUR_MS).toISOString(),
          received: { credits: 1_500, resources: [] },
        }),
      })
      renderPage()
      expect(await screen.findByText('1,500 cr')).toBeInTheDocument()
      api.state.shop = { ...api.state.shop, daily_gift: buildDailyGift({ is_first: false }) }
      return api
    }
    const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
    const openButton = () => screen.queryByRole('button', { name: 'Open the gift' })

    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
    })
    afterEach(() => {
      vi.useRealTimers()
    })

    it('has the next one without a reload', async () => {
      await renderTakenGift()
      await wait(HOUR_MS - 60_000)
      expect(openButton()).not.toBeInTheDocument()
      await wait(61_000)
      expect(openButton()).toBeInTheDocument()
    })

    it('tries again when the store could not be loaded', async () => {
      await renderTakenGift()
      vi.mocked(window.fetch).mockImplementationOnce(async () =>
        requestErrorResponse(500, { error: 'internal_error' }),
      )
      await wait(HOUR_MS + 1_000)
      expect(screen.getByText('Your next gift is on its way.')).toBeInTheDocument()
      await wait(10_000)
      expect(openButton()).toBeInTheDocument()
    })

    it('looks for the next one when the player comes back to the page', async () => {
      await renderTakenGift()
      const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
      fireEvent(document, new Event('visibilitychange'))
      await wait(5 * HOUR_MS)
      expect(openButton()).not.toBeInTheDocument()

      visibility.mockReturnValue('visible')
      fireEvent(document, new Event('visibilitychange'))
      await wait(10_000)
      expect(openButton()).toBeInTheDocument()
    })
  })

  it('keeps the daily gift when it could not be opened', async () => {
    const api = stubShopApi({ daily_gift: buildDailyGift() })
    renderPage()
    const button = await screen.findByRole('button', { name: 'Open the gift' })
    vi.mocked(window.fetch).mockImplementationOnce(async () =>
      requestErrorResponse(500, { error: 'internal_error' }),
    )
    fireEvent.click(button)
    expect(await screen.findByText(/could not be opened/)).toBeInTheDocument()

    fireEvent.click(button)
    expect(await screen.findByText('14 Water Ice', undefined, AMOUNT_COUNTED)).toBeInTheDocument()
    expect(api.requests).toContain('POST /v1/shop/gift/claim')
  })

  it('tells a buyer the conditions beside each button', async () => {
    stubShopApi({ deals: [buildShopDeal()] })
    renderPage()

    const vip = await screen.findByRole('region', { name: 'VIP' })
    const deal = screen.getByRole('region', { name: 'Starter pack' })
    expect(vip).toHaveTextContent('Billed monthly until you cancel')
    expect(deal).toHaveTextContent('One payment')
    expect(vip).toHaveTextContent('A started month is not refunded.')
    expect(deal).toHaveTextContent('Not refundable once delivered.')
    for (const card of [vip, deal]) {
      expect(within(card).getByRole('link', { name: 'Terms of sale' })).toHaveAttribute(
        'href',
        '/legal/sales',
      )
    }
  })

  it('no longer sells a deal whose time is over', async () => {
    stubShopApi({ deals: [buildShopDeal({ ends_at: '2020-01-01T00:00:00.000Z' })] })
    renderPage()

    expect(await screen.findByText('This offer has ended.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Buy' })).not.toBeInTheDocument()
  })

  it('has a friendly word when there is no deal, and says when the store is closed', async () => {
    stubShopApi()
    const { unmount } = renderPage()
    expect(await screen.findByText(/No deal right now, commander/)).toBeInTheDocument()
    unmount()

    stubShopApi({ enabled: false, vip: null })
    renderPage()
    expect(await screen.findByText('The store is closed.')).toBeInTheDocument()
  })

  it('cancels the renewal of the VIP after a confirmation, also in a closed store', async () => {
    const api = stubShopApi({
      enabled: false,
      vip: buildShopVip({ status: 'active', paid_until: PAID_UNTIL }),
    })
    renderPage()

    expect(await screen.findByText(/Renews on/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Subscribe' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel renewal' }))
    fireEvent.click(screen.getByRole('button', { name: 'Keep VIP' }))
    expect(api.requests).not.toContain('POST /v1/shop/vip/cancel')

    fireEvent.click(screen.getByRole('button', { name: 'Cancel renewal' }))
    const dialog = screen.getByRole('dialog', { name: 'Cancel the renewal of VIP?' })
    fireEvent.click(dialog.querySelector('footer button:last-child')!)

    expect(await screen.findByText(/It does not renew/)).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Cancel renewal' })).not.toBeInTheDocument()
  })

  it('explains a failed payment, and offers to subscribe again or to cancel', async () => {
    stubShopApi({ vip: buildShopVip({ status: 'payment_failed', paid_until: PAID_UNTIL }) })
    const { unmount } = renderPage()

    expect(await screen.findByText(/last payment did not go through/)).toBeInTheDocument()
    expect(screen.queryByText(/Renews on/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Subscribe' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel renewal' }))
    expect(screen.getByRole('dialog')).toHaveTextContent('You will not be charged again.')
    unmount()

    stubShopApi({
      enabled: false,
      vip: buildShopVip({ status: 'payment_failed', paid_until: PAID_UNTIL }),
    })
    renderPage()
    expect(await screen.findByRole('button', { name: 'Cancel renewal' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Subscribe' })).not.toBeInTheDocument()
  })

  it('offers a retry when the store cannot be loaded', async () => {
    vi.spyOn(window, 'fetch').mockImplementation(async () =>
      requestErrorResponse(500, { error: 'internal_error' }),
    )
    renderPage()
    expect(await screen.findByText('The store could not be loaded.')).toBeInTheDocument()

    stubShopApi()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(screen.getByRole('region', { name: 'VIP' })).toBeInTheDocument())
  })
})
