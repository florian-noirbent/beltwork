import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { expectNoAxeViolations } from '../../test/axe'
import { buildFactoryJob } from '../../test/fixtures/apiResponses'
import { renderInShop, stubShopApi } from '../../test/fixtures/shopHarness'
import { buildDailyGift } from '../../test/fixtures/shopResponses'
import { buildBuildingRow } from '../../test/fixtures/stationRows'
import { DailyGiftPopup } from './DailyGiftPopup'
import { SaveAccountPopup } from './SaveAccountPopup'
import { StoreLink } from './StoreLink'

const POPUP = { name: 'Daily gift unlocked' }

afterEach(() => localStorage.clear())

describe('DailyGiftPopup', () => {
  it('opens when the refinery is built, gives the first gift to a guest and shows what it was', async () => {
    const api = stubShopApi({ enabled: false, vip: null })
    const page = (
      <>
        <DailyGiftPopup />
        <StoreLink onClick={vi.fn()} />
      </>
    )
    const { announce, wallet, station } = renderInShop(page, { profile: { authType: 'guest' } })
    await waitFor(() => expect(api.requests).toEqual(['GET /v1/shop']))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    api.state.shop = { ...api.state.shop, daily_gift: buildDailyGift() }
    announce('station.building.construction.completed.v1')

    const popup = await screen.findByRole('dialog', POPUP)
    await expectNoAxeViolations(popup)
    const storeLink = screen.getByRole('link', { name: /^Store ?Free gift$/, hidden: true })
    expect(storeLink).toHaveClass('bw-gift-glow')

    fireEvent.click(screen.getByRole('button', { name: 'Open the gift' }))
    expect(await screen.findByText('You received:')).toBeInTheDocument()
    await waitFor(() => expect(popup).toHaveTextContent('14 Water Ice'), { timeout: 3_000 })
    expect(popup).toHaveTextContent('Next gift in')
    expect(storeLink).not.toHaveClass('bw-gift-glow')
    expect(wallet.refresh).toHaveBeenCalled()
    expect(station.refreshStationSnapshot).toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('does not come back once it was closed', async () => {
    stubShopApi({ daily_gift: buildDailyGift() })
    const { unmount } = renderInShop(<DailyGiftPopup />)
    await screen.findByRole('dialog', POPUP)
    fireEvent.click(screen.getByRole('button', { name: 'Later' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    unmount()

    const api = stubShopApi({ daily_gift: buildDailyGift() })
    renderInShop(<DailyGiftPopup />)
    await waitFor(() => expect(api.requests).toHaveLength(1))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('introduces only the first gift, and leaves it to the store page there', async () => {
    const later = stubShopApi({ daily_gift: buildDailyGift({ is_first: false }) })
    const { unmount } = renderInShop(<DailyGiftPopup />)
    await waitFor(() => expect(later.requests).toHaveLength(1))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    unmount()

    const api = stubShopApi({ daily_gift: buildDailyGift() })
    renderInShop(<DailyGiftPopup />, { path: '/store' })
    await waitFor(() => expect(api.requests).toHaveLength(1))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('takes turns with the popup that asks to save the account', async () => {
    stubShopApi({ daily_gift: buildDailyGift() })
    renderInShop(
      <>
        <SaveAccountPopup />
        <DailyGiftPopup />
      </>,
      {
        profile: { authType: 'guest' },
        buildings: [
          buildBuildingRow({
            building_type: 'refinery',
            factory_job: buildFactoryJob({ blueprint_id: 'refine_metal_plates' }),
          }),
        ],
      },
    )
    await screen.findByRole('dialog')
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Later' }))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
  })
})
