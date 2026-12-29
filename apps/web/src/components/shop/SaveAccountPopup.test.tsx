import { fireEvent, screen, waitFor } from '@testing-library/react'
import { Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import { StorePage } from '../../pages/StorePage'
import { buildFactoryJob } from '../../test/fixtures/apiResponses'
import { renderInShop, stubShopApi } from '../../test/fixtures/shopHarness'
import { buildBuildingRow } from '../../test/fixtures/stationRows'
import { SaveAccountPopup } from './SaveAccountPopup'

const GUEST = { authType: 'guest' } as const

function refineryWith(blueprintId: string) {
  return buildBuildingRow({
    building_type: 'refinery',
    factory_job: buildFactoryJob({ blueprint_id: blueprintId }),
  })
}

const page = (
  <>
    <SaveAccountPopup />
    <Routes>
      <Route path="/store" element={<StorePage />} />
      <Route path="*" element={null} />
    </Routes>
  </>
)

afterEach(() => localStorage.clear())

describe('SaveAccountPopup', () => {
  it('asks a guest who refines metal once, also with the store switched off', async () => {
    stubShopApi({ enabled: false, vip: null })
    const options = { profile: GUEST, buildings: [refineryWith('refine_metal_plates')] }
    const { unmount } = renderInShop(page, options)

    expect(await screen.findByRole('dialog', { name: 'Save your account' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Later' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    unmount()

    const api = stubShopApi()
    renderInShop(page, options)
    await waitFor(() => expect(api.requests).toEqual(['GET /v1/shop']))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('saves the account in place, says so, and does not ask again', async () => {
    stubShopApi()
    const { session } = renderInShop(page, {
      profile: GUEST,
      buildings: [refineryWith('refine_metal_plates')],
    })

    fireEvent.change(await screen.findByLabelText('Email'), {
      target: { value: 'ada@example.com' },
    })
    for (const label of ['Password', 'Confirm password']) {
      fireEvent.change(screen.getByLabelText(label), { target: { value: 'long enough' } })
    }
    fireEvent.click(screen.getByRole('button', { name: 'Save my account' }))

    expect(await screen.findByRole('dialog', { name: 'Your account is saved' })).toBeInTheDocument()
    expect(session.updateAccount).toHaveBeenCalledExactlyOnceWith({
      email: 'ada@example.com',
      password: 'long enough',
    })
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('asks nothing for another blueprint, nor from a player with an account', async () => {
    const api = stubShopApi()
    const { unmount } = renderInShop(page, {
      profile: GUEST,
      buildings: [refineryWith('refine_coolant_cells')],
    })
    await waitFor(() => expect(api.requests).toContain('GET /v1/objectives'))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    unmount()

    api.requests.length = 0
    renderInShop(page, { buildings: [refineryWith('refine_metal_plates')] })
    await waitFor(() => expect(api.requests).toEqual(['GET /v1/shop']))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('asks a guest each time they try to buy, until they have an account', async () => {
    const api = stubShopApi({ account_required: true })
    const { saveAccount } = renderInShop(page, { path: '/store', profile: GUEST })

    for (let attempt = 0; attempt < 2; attempt += 1) {
      fireEvent.click(await screen.findByRole('button', { name: 'Subscribe' }))
      expect(screen.getByRole('dialog')).toHaveTextContent('Save your account before you buy')
      fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    }

    const loads = api.requests.length
    saveAccount()
    await waitFor(() => expect(api.requests).toHaveLength(loads + 1))
  })
})
