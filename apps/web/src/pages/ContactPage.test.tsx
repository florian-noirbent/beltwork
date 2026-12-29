import { apiRoutes, CONTACT_MESSAGE_MAX_LENGTH } from '@beltwork/contracts'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { expectNoAxeViolations } from '../test/axe'
import { routeResponse } from '../test/fixtures/apiResponses'
import { buildAuthSession } from '../test/fixtures/authSession'
import { buildSiteResponse, renderOnSite, stubSiteApi } from '../test/fixtures/siteHarness'
import { ContactPage } from './ContactPage'

const route = apiRoutes.site.sendContactMessage

async function fillIn(message = 'My rig is stuck.') {
  fireEvent.change(await screen.findByLabelText('Your email'), {
    target: { value: 'pilot@example.com' },
  })
  fireEvent.change(screen.getByLabelText('Your message'), { target: { value: message } })
}

const send = () => fireEvent.click(screen.getByRole('button', { name: 'Send' }))

describe('ContactPage', () => {
  it('sends the message, then confirms it in place of the form, with no axe violation', async () => {
    const api = stubSiteApi(buildSiteResponse(), route)
    const { page } = renderOnSite(<ContactPage />)
    await fillIn()
    await expectNoAxeViolations(page)
    expect(document.title).toBe('Contact - Beltwork')

    fireEvent.change(screen.getByLabelText('What is it about?'), { target: { value: 'bug' } })
    send()

    const confirmation = await screen.findByRole('status')
    expect(confirmation).toHaveTextContent('your message is sent')
    expect(confirmation).toHaveTextContent('pilot@example.com')
    // An effect moves the focus, which can come just after the text.
    await waitFor(() => expect(confirmation).toHaveFocus())
    expect(screen.queryByLabelText('Your message')).not.toBeInTheDocument()
    expect(api.sent).toEqual([
      {
        path: route.path,
        body: {
          topic: 'bug',
          email: 'pilot@example.com',
          message: 'My rig is stuck.',
          website: '',
        },
      },
    ])
    await expectNoAxeViolations(page)

    fireEvent.click(screen.getByRole('button', { name: 'Write another message' }))
    expect(screen.getByLabelText('Your message')).toHaveValue('')
  })

  it('takes the topic from the address and the email from the profile', async () => {
    stubSiteApi(buildSiteResponse())
    renderOnSite(<ContactPage />, {
      path: '/contact?topic=report',
      session: buildAuthSession({ email: 'ada@example.com' }),
    })

    expect(await screen.findByLabelText('What is it about?')).toHaveDisplayValue(
      'Report a player or a chat message',
    )
    expect(screen.getByLabelText('Your email')).toHaveValue('ada@example.com')
  })

  it('starts with a question when the address names an unknown topic', async () => {
    stubSiteApi(buildSiteResponse())
    renderOnSite(<ContactPage />, { path: '/contact?topic=nonsense' })

    expect(await screen.findByLabelText('What is it about?')).toHaveValue('question')
  })

  it.each([
    {
      answer: () => routeResponse(route, 429, { error: 'rate_limited' }),
      reason: /too many attempts/i,
    },
    {
      answer: () => routeResponse(route, 503, { error: 'email_unavailable' }),
      reason: /cannot send emails right now/i,
    },
    {
      answer: () => routeResponse(route, 400, { error: 'invalid_payload', details: [] }),
      reason: /check your email address/i,
    },
    { answer: () => Promise.reject(new TypeError('offline')), reason: /could not be sent/i },
  ])('keeps the text and says why when it was not sent: $reason', async ({ answer, reason }) => {
    const api = stubSiteApi(buildSiteResponse({ publisher: { email: 'hello@example.com' } }), route)
    api.answer = answer
    renderOnSite(<ContactPage />)
    await fillIn()
    send()

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(reason)
    expect(alert).toHaveTextContent('hello@example.com')
    expect(screen.getByLabelText('Your message')).toHaveValue('My rig is stuck.')
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled()
  })

  it('sends one message however often the button is pressed', async () => {
    const api = stubSiteApi(buildSiteResponse(), route)
    let finish: (response: Response) => void = () => undefined
    api.answer = () => new Promise<Response>((resolve) => (finish = resolve))
    renderOnSite(<ContactPage />)
    await fillIn()
    send()

    const button = screen.getByRole('button', { name: 'Sending...' })
    expect(button).toBeDisabled()
    fireEvent.submit(button.closest('form')!)
    await screen.findByRole('button', { name: 'Sending...' })
    expect(api.sent).toHaveLength(1)

    finish(routeResponse(route, 200, { ok: true }))
    expect(await screen.findByRole('status')).toBeInTheDocument()
  })

  it('counts the characters left near the limit only', async () => {
    stubSiteApi(buildSiteResponse())
    renderOnSite(<ContactPage />)
    await fillIn()
    expect(screen.queryByText(/characters left/)).not.toBeInTheDocument()

    await fillIn('a'.repeat(CONTACT_MESSAGE_MAX_LENGTH - 12))
    expect(screen.getByLabelText('Your message')).toHaveAccessibleDescription('12 characters left')
  })

  it('has a trap for bots that people do not meet', async () => {
    stubSiteApi(buildSiteResponse())
    const { container } = renderOnSite(<ContactPage />)
    await fillIn()

    const trap = container.querySelector('input[name="website"]')!
    expect(trap).toHaveAttribute('tabindex', '-1')
    expect(trap).toHaveAttribute('autocomplete', 'off')
    expect(trap.closest('[aria-hidden="true"]')).not.toBeNull()
  })

  it('gives the address of the publisher when the server cannot send emails', async () => {
    stubSiteApi(
      buildSiteResponse({ email_available: false, publisher: { email: 'hello@example.com' } }),
    )
    const { page } = renderOnSite(<ContactPage />)

    expect(await screen.findByText(/isn't available yet/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'hello@example.com' })).toHaveAttribute(
      'href',
      'mailto:hello@example.com',
    )
    expect(screen.queryByLabelText('Your message')).not.toBeInTheDocument()
    await expectNoAxeViolations(page)
  })

  it('shows the form when the state of the server is unknown', async () => {
    stubSiteApi(null)
    renderOnSite(<ContactPage />)

    expect(await screen.findByLabelText('Your message')).toBeInTheDocument()
  })
})
