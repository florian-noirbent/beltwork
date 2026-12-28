import { apiRoutes } from '@beltwork/contracts'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ApiRequestError } from '../api/errors'
import { expectNoAxeViolations } from '../test/axe'
import { buildAuthSession } from '../test/fixtures/authSession'
import { renderOnSite } from '../test/fixtures/siteHarness'
import { ResetPasswordPage } from './ResetPasswordPage'

const PATH = '/reset-password#token=secret-token'

function renderPage(
  path = PATH,
  resetPassword: (token: string, password: string) => Promise<void> = async () => undefined,
) {
  const spy = vi.fn(resetPassword)
  const session = { ...buildAuthSession(), hasSession: false, resetPassword: spy }
  return { ...renderOnSite(<ResetPasswordPage />, { path, session }), resetPassword: spy }
}

function save() {
  fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'new-password' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save and open my station' }))
}

function refusal(status: number, code: ConstructorParameters<typeof ApiRequestError>[2]) {
  return () => Promise.reject(new ApiRequestError(apiRoutes.auth.resetPassword, status, code))
}

describe('ResetPasswordPage', () => {
  it('takes the token out of the address at once, then opens the station', async () => {
    const { address, page, resetPassword } = renderPage()

    expect(address()).toBe('/reset-password')
    const field = screen.getByLabelText('New password')
    expect(field).toHaveAccessibleDescription(/8 to 128 characters/)
    expect(field).toHaveAttribute('minlength', '8')
    await expectNoAxeViolations(page)

    save()
    await waitFor(() => expect(address()).toBe('/station'))
    expect(resetPassword).toHaveBeenCalledExactlyOnceWith('secret-token', 'new-password')
  })

  it('offers a new link when the address holds no token', async () => {
    const { page } = renderPage('/reset-password')

    expect(screen.getByRole('alert')).toHaveTextContent('no longer valid')
    expect(screen.getByRole('link', { name: 'Request a new link' })).toHaveAttribute(
      'href',
      '/forgot-password',
    )
    await expectNoAxeViolations(page)
  })

  it('offers a new link when the token is refused', async () => {
    renderPage(PATH, refusal(400, 'invalid_reset_token'))
    save()

    expect(await screen.findByRole('link', { name: 'Request a new link' })).toBeInTheDocument()
    expect(screen.queryByLabelText('New password')).not.toBeInTheDocument()
  })

  it.each([
    { reject: refusal(429, 'rate_limited'), reason: /too many attempts/i },
    { reject: refusal(400, 'invalid_payload'), reason: /8 to 128 characters/ },
    { reject: () => Promise.reject(new TypeError('offline')), reason: /could not be changed/i },
  ])('keeps the password and says why it failed: $reason', async ({ reject, reason }) => {
    const { address } = renderPage(PATH, reject)
    save()

    expect(await screen.findByRole('alert')).toHaveTextContent(reason)
    expect(screen.getByLabelText('New password')).toHaveValue('new-password')
    expect(address()).toBe('/reset-password')
  })
})
