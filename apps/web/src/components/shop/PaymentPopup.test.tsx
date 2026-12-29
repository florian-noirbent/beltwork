import { apiRoutes } from '@beltwork/contracts'
import { act, fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiRequestError } from '../../api/errors'
import { openStripeForm, requestDelivery, type StripeForm } from '../../features/shop/stripe'
import { StorePage } from '../../pages/StorePage'
import { DEAL_ENDS_AT, renderInShop, stubShopApi } from '../../test/fixtures/shopHarness'
import { buildShopDeal, buildShopVip } from '../../test/fixtures/shopResponses'
import { PaymentPopup } from './PaymentPopup'
import { SaveAccountPopup } from './SaveAccountPopup'

vi.mock('../../features/shop/stripe', () => ({
  openStripeForm: vi.fn(),
  requestDelivery: vi.fn(),
}))

/** In place of Stripe's frame. */
const stripeForm: StripeForm = {
  stripe: {} as StripeForm['stripe'],
  clientSecret: 'secret',
  Checkout: ({ onPaid, clientSecret }) => (
    <button type="button" onClick={onPaid}>
      Pay with {clientSecret}
    </button>
  ),
}

const deals = [buildShopDeal({ ends_at: DEAL_ENDS_AT })]

function renderStore() {
  return renderInShop(
    <>
      <StorePage />
      <PaymentPopup />
      <SaveAccountPopup />
    </>,
    { path: '/store' },
  )
}

function refusal(status: number, code: ConstructorParameters<typeof ApiRequestError>[2]) {
  return new ApiRequestError(apiRoutes.shop.createCheckout, status, code)
}

/** Asks for the delivery right away. */
function consent() {
  fireEvent.click(screen.getByRole('checkbox'))
}

function isPaymentLocked() {
  return screen.getByRole('button', { name: /^Pay with/ }).closest('[inert]') !== null
}

async function settle(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.mocked(openStripeForm).mockReset().mockResolvedValue(stripeForm)
  vi.mocked(requestDelivery).mockReset().mockResolvedValue(stripeForm)
})

describe('PaymentPopup', () => {
  it('pays in the game, thanks at once, and loads until the purchase shows', async () => {
    const api = stubShopApi({ deals })
    const { wallet, station } = renderStore()
    await settle()

    fireEvent.click(screen.getByRole('button', { name: 'Buy' }))
    expect(screen.getByRole('dialog', { name: 'Pay for Starter pack' })).toBeInTheDocument()
    const consentBox = screen.getByRole('checkbox', {
      name: /deliver my purchase right away.* lose my right to withdraw within 14 days/i,
    })
    expect(consentBox).not.toBeChecked()
    await settle()
    expect(openStripeForm).toHaveBeenCalledExactlyOnceWith({ kind: 'deal', deal: deals[0] })
    expect(isPaymentLocked()).toBe(true)

    const terms = within(screen.getByRole('dialog')).getByRole('link', { name: /terms of sale/ })
    expect(terms).toHaveAttribute('href', '/legal/sales')
    expect(terms).toHaveAttribute('target', '_blank')

    consent()
    await settle()
    expect(requestDelivery).toHaveBeenCalledExactlyOnceWith(
      { kind: 'deal', deal: deals[0] },
      stripeForm,
    )
    expect(isPaymentLocked()).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Pay with secret' }))
    const thanks = screen.getByRole('dialog', { name: 'Thank you!' })
    expect(thanks).toHaveTextContent('Starter pack arrives in a moment')
    await settle(2_000)
    expect(thanks).toHaveTextContent('Starter pack arrives in a moment')

    fireEvent.click(screen.getByRole('button', { name: 'Back to the game' }))
    expect(screen.getByRole('status')).toHaveTextContent('Your purchase is on its way')
    expect(screen.queryByRole('button', { name: 'Buy' })).not.toBeInTheDocument()

    api.state.shop = { ...api.state.shop, deals: [] }
    await settle(2_000)
    expect(screen.getByText(/No deal right now/)).toBeInTheDocument()
    expect(wallet.refresh).toHaveBeenCalled()
    expect(station.refreshStationSnapshot).toHaveBeenCalled()

    const requests = api.requests.length
    await settle(60_000)
    expect(api.requests).toHaveLength(requests)
  })

  it('locks the form until the consent is recorded, and again without it', async () => {
    stubShopApi({ deals })
    let record: (form: StripeForm) => void = () => {}
    vi.mocked(requestDelivery).mockReturnValueOnce(
      new Promise((resolve) => {
        record = resolve
      }),
    )
    renderStore()
    await settle()
    fireEvent.click(screen.getByRole('button', { name: 'Buy' }))
    // Ticked before the form has loaded.
    consent()
    await settle()
    expect(isPaymentLocked()).toBe(true)

    // The first checkout had expired.
    record({ ...stripeForm, clientSecret: 'new secret' })
    await settle()
    expect(screen.getByRole('button', { name: 'Pay with new secret' })).toBeInTheDocument()
    expect(isPaymentLocked()).toBe(false)

    fireEvent.click(screen.getByRole('checkbox'))
    expect(isPaymentLocked()).toBe(true)
  })

  it('keeps the form closed when the consent cannot be recorded', async () => {
    stubShopApi({ deals })
    vi.mocked(requestDelivery).mockRejectedValueOnce(refusal(503, 'payments_unavailable'))
    renderStore()
    await settle()
    fireEvent.click(screen.getByRole('button', { name: 'Buy' }))
    consent()
    await settle()
    expect(screen.queryByRole('button', { name: /^Pay with/ })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await settle()
    expect(screen.getByRole('checkbox')).not.toBeChecked()
    expect(isPaymentLocked()).toBe(true)
  })

  it('says when the VIP is active', async () => {
    const api = stubShopApi()
    renderStore()
    await settle()
    fireEvent.click(screen.getByRole('button', { name: 'Subscribe' }))
    expect(screen.getByRole('checkbox', { name: /I pay for the days I had it/ })).toBeRequired()
    consent()
    await settle()

    api.state.shop = { ...api.state.shop, vip: buildShopVip({ status: 'active' }) }
    fireEvent.click(screen.getByRole('button', { name: 'Pay with secret' }))
    await settle()

    expect(screen.getByRole('dialog')).toHaveTextContent('VIP is active.')
  })

  it('offers to try again when the form does not open', async () => {
    stubShopApi({ deals })
    vi.mocked(openStripeForm).mockRejectedValueOnce(refusal(503, 'payments_unavailable'))
    renderStore()
    await settle()
    fireEvent.click(screen.getByRole('button', { name: 'Buy' }))
    await settle()
    expect(screen.getByRole('alert')).toHaveTextContent('could not be opened')

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await settle()
    expect(screen.getByRole('button', { name: 'Pay with secret' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('loads the store again when the offer is gone', async () => {
    const api = stubShopApi({ deals })
    vi.mocked(openStripeForm).mockRejectedValueOnce(refusal(409, 'deal_not_available'))
    renderStore()
    await settle()
    api.state.shop = { ...api.state.shop, deals: [] }

    fireEvent.click(screen.getByRole('button', { name: 'Buy' }))
    await settle()

    expect(screen.getByRole('alert')).toHaveTextContent('no longer available')
    expect(screen.getByText(/No deal right now/)).toBeInTheDocument()
  })

  it('asks for an account when the API does', async () => {
    stubShopApi({ deals })
    vi.mocked(openStripeForm).mockRejectedValueOnce(refusal(409, 'account_required'))
    renderStore()
    await settle()
    fireEvent.click(screen.getByRole('button', { name: 'Buy' }))
    await settle()

    expect(screen.getByRole('dialog')).toHaveAccessibleName('Save your account')
  })
})
