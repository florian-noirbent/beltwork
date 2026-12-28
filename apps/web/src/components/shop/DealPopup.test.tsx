import { fireEvent, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DEAL_ENDS_AT, renderInShop, stubShopApi } from '../../test/fixtures/shopHarness'
import { buildShopDeal } from '../../test/fixtures/shopResponses'
import { DealPopup } from './DealPopup'

const SHOW_REQUEST = 'POST /v1/shop/deals/starter_pack/show'
const POPUP = { name: 'New deal: Starter pack' }

describe('DealPopup', () => {
  it('shows a deal that a finished construction unlocks, starts its time limit, and stays closed', async () => {
    const api = stubShopApi()
    const { announce } = renderInShop(<DealPopup />)
    await waitFor(() => expect(api.requests).toEqual(['GET /v1/shop']))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    api.state.shop = { ...api.state.shop, deals: [buildShopDeal()] }
    announce('station.building.construction.completed.v1')

    const popup = await screen.findByRole('dialog', POPUP)
    expect(popup).toHaveTextContent('20,000 cr')
    expect(popup).toHaveTextContent('200 Water Ice')
    expect(popup).toHaveTextContent('You can withdraw within 14 days. Terms of sale')
    expect(await screen.findByText(/^Ends in /)).toBeInTheDocument()
    expect(api.requests).toEqual(['GET /v1/shop', 'GET /v1/shop', SHOW_REQUEST])

    fireEvent.click(screen.getByRole('button', { name: 'Not now' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('does not show a deal that the player has already seen', async () => {
    const api = stubShopApi({ deals: [buildShopDeal({ ends_at: DEAL_ENDS_AT })] })
    renderInShop(<DealPopup />)

    await waitFor(() => expect(api.requests).toHaveLength(1))
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(api.requests).not.toContain(SHOW_REQUEST)
  })

  it('waits for the player to look at the page before it starts the time limit', async () => {
    const api = stubShopApi({ deals: [buildShopDeal()] })
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    renderInShop(<DealPopup />)
    await waitFor(() => expect(api.requests).toEqual(['GET /v1/shop']))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    visibility.mockReturnValue('visible')
    fireEvent(document, new Event('visibilitychange'))

    expect(await screen.findByRole('dialog', POPUP)).toBeInTheDocument()
    expect(api.requests).toContain(SHOW_REQUEST)
  })

  it('leaves the deals to the store page', async () => {
    const api = stubShopApi({ deals: [buildShopDeal()] })
    renderInShop(<DealPopup />, { path: '/store' })

    await waitFor(() => expect(api.requests).toHaveLength(1))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})
