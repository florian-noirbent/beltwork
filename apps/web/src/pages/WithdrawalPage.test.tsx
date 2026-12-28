import { apiRoutes } from '@beltwork/contracts'
import { fireEvent, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { expectNoAxeViolations } from '../test/axe'
import { routeResponse } from '../test/fixtures/apiResponses'
import { buildAuthSession } from '../test/fixtures/authSession'
import { buildSiteResponse, renderOnSite, stubSiteApi } from '../test/fixtures/siteHarness'
import { WithdrawalPage } from './WithdrawalPage'

const route = apiRoutes.site.requestWithdrawal

async function fillInAndContinue(email = 'buyer@example.com') {
  fireEvent.change(await screen.findByLabelText('Your name'), { target: { value: 'Ada Pilot' } })
  fireEvent.change(screen.getByLabelText('Email of the purchase'), { target: { value: email } })
  fireEvent.click(screen.getByRole('radio', { name: 'VIP subscription' }))
  fireEvent.change(screen.getByLabelText(/^Details/), { target: { value: 'Receipt 1234' } })
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
}

const confirm = () => fireEvent.click(screen.getByRole('button', { name: 'Confirm withdrawal' }))

describe('WithdrawalPage', () => {
  it('restates the request, sends it once confirmed, and gives its date', async () => {
    const api = stubSiteApi(buildSiteResponse(), route)
    const { page } = renderOnSite(<WithdrawalPage />)
    expect(screen.getByText(/within 14 days .* without giving a reason/)).toBeInTheDocument()
    await screen.findByLabelText('Your name')
    await expectNoAxeViolations(page)

    await fillInAndContinue()
    expect(screen.getByRole('heading', { name: 'Check your request' })).toHaveFocus()
    for (const value of ['VIP subscription', 'Ada Pilot', 'buyer@example.com', 'Receipt 1234']) {
      expect(screen.getByText(value)).toBeInTheDocument()
    }
    expect(api.sent).toEqual([])
    await expectNoAxeViolations(page)

    confirm()
    const confirmation = await screen.findByRole('status')
    expect(confirmation).toHaveTextContent(/We received your withdrawal on .*\d{4}/)
    expect(confirmation).toHaveTextContent('on its way to buyer@example.com')
    expect(confirmation.querySelector('time')).toHaveAttribute('datetime')
    expect(api.sent).toEqual([
      {
        path: route.path,
        body: {
          name: 'Ada Pilot',
          email: 'buyer@example.com',
          product: 'vip',
          details: 'Receipt 1234',
          website: '',
        },
      },
    ])
    await expectNoAxeViolations(page)
  })

  it('keeps what was typed when the buyer goes back', async () => {
    stubSiteApi(buildSiteResponse())
    renderOnSite(<WithdrawalPage />)
    await fillInAndContinue()

    fireEvent.click(screen.getByRole('button', { name: 'Change something' }))

    expect(screen.getByLabelText('Your name')).toHaveValue('Ada Pilot')
    expect(screen.getByRole('radio', { name: 'VIP subscription' })).toBeChecked()
  })

  it('does not go on with an address that the server would refuse', async () => {
    stubSiteApi(buildSiteResponse())
    renderOnSite(<WithdrawalPage />, { session: buildAuthSession({ email: 'ada@example.com' }) })
    expect(await screen.findByLabelText('Email of the purchase')).toHaveValue('ada@example.com')

    // A browser takes an address without a dot.
    await fillInAndContinue('buyer@example')

    expect(screen.getByRole('alert')).toHaveTextContent(/check your name, your email address/i)
    expect(screen.queryByRole('button', { name: 'Confirm withdrawal' })).not.toBeInTheDocument()
  })

  it('lets the buyer confirm again after a failure', async () => {
    const api = stubSiteApi(buildSiteResponse(), route)
    const succeed = api.answer
    api.answer = () => routeResponse(route, 429, { error: 'rate_limited' })
    renderOnSite(<WithdrawalPage />)
    await fillInAndContinue()
    confirm()
    expect(await screen.findByRole('alert')).toHaveTextContent(/too many attempts/i)
    expect(screen.getByText('Receipt 1234')).toBeInTheDocument()

    api.answer = succeed
    confirm()
    expect(await screen.findByRole('status')).toBeInTheDocument()
  })

  it('gives the address of the publisher when the server cannot send emails', async () => {
    stubSiteApi(
      buildSiteResponse({ email_available: false, publisher: { email: 'hello@example.com' } }),
    )
    renderOnSite(<WithdrawalPage />)

    expect(await screen.findByRole('link', { name: 'hello@example.com' })).toBeInTheDocument()
  })
})
