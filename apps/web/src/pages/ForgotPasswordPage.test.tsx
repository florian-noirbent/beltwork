import { apiRoutes } from '@beltwork/contracts'
import { fireEvent, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { expectNoAxeViolations } from '../test/axe'
import { routeResponse } from '../test/fixtures/apiResponses'
import { buildSiteResponse, renderOnSite, stubSiteApi } from '../test/fixtures/siteHarness'
import { ForgotPasswordPage } from './ForgotPasswordPage'

const route = apiRoutes.auth.requestPasswordReset

async function request() {
  fireEvent.change(await screen.findByLabelText('Email'), {
    target: { value: 'pilot@example.com' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Send me a link' }))
}

describe('ForgotPasswordPage', () => {
  it('requests a link and never says whether the account exists', async () => {
    const api = stubSiteApi(buildSiteResponse(), route)
    const { page } = renderOnSite(<ForgotPasswordPage />)
    await screen.findByLabelText('Email')
    await expectNoAxeViolations(page)
    await request()

    expect(await screen.findByRole('status')).toHaveTextContent(
      'If an account has this email, a link is on its way. It works for one hour.',
    )
    expect(api.sent).toEqual([{ path: route.path, body: { email: 'pilot@example.com' } }])
  })

  it.each([
    {
      answer: () => routeResponse(route, 429, { error: 'rate_limited' }),
      reason: /too many attempts/i,
    },
    {
      answer: () => routeResponse(route, 400, { error: 'invalid_payload', details: [] }),
      reason: /check the email address/i,
    },
    { answer: () => Promise.reject(new TypeError('offline')), reason: /could not be requested/i },
  ])('keeps the email and says why it failed: $reason', async ({ answer, reason }) => {
    const api = stubSiteApi(buildSiteResponse(), route)
    api.answer = answer
    renderOnSite(<ForgotPasswordPage />)
    await request()

    expect(await screen.findByRole('alert')).toHaveTextContent(reason)
    expect(screen.getByLabelText('Email')).toHaveValue('pilot@example.com')
  })

  it('says so when the server cannot send emails', async () => {
    stubSiteApi(buildSiteResponse({ email_available: false }))
    renderOnSite(<ForgotPasswordPage />)

    expect(await screen.findByText(/isn't available yet/)).toBeInTheDocument()
    expect(screen.queryByLabelText('Email')).not.toBeInTheDocument()
  })
})
