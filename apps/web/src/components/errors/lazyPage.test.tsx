import { fireEvent, render, screen } from '@testing-library/react'
import { type ReactNode, Suspense } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { expectNoAxeViolations } from '../../test/axe'
import { lazyPage } from './lazyPage'
import { RouteErrorBoundary } from './RouteErrorBoundary'

function Market() {
  return <p>Market content</p>
}

function renderPage(page: ReactNode) {
  return render(
    <MemoryRouter initialEntries={['/market']}>
      <RouteErrorBoundary pageName="market" homePath="/station">
        <Suspense fallback={<p>Loading</p>}>{page}</Suspense>
      </RouteErrorBoundary>
    </MemoryRouter>,
  )
}

describe('lazyPage', () => {
  it('downloads the page once, preloaded or not', async () => {
    const load = vi.fn(async () => Market)
    const page = lazyPage(load)
    expect(load).not.toHaveBeenCalled()

    page.preload()
    renderPage(<page.Component />)

    expect(await screen.findByText('Market content')).toBeInTheDocument()
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('downloads the page again after a failed preload', async () => {
    const load = vi.fn(async () => Market).mockRejectedValueOnce(new TypeError('offline'))
    const page = lazyPage(load)

    page.preload()
    await vi.waitFor(() => expect(load.mock.settledResults[0]?.type).toBe('rejected'))
    renderPage(<page.Component />)

    expect(await screen.findByText('Market content')).toBeInTheDocument()
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('offers a reload when the page cannot be downloaded', async () => {
    // React reports each caught render error on the console; the test asserts on the fallback.
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const reload = vi.fn()
    vi.stubGlobal('location', { ...window.location, reload })
    const page = lazyPage(() => Promise.reject(new TypeError('Failed to fetch')))
    const { container } = renderPage(<page.Component />)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The market page could not be loaded.',
    )
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to the station' })).toBeInTheDocument()
    await expectNoAxeViolations(container)

    fireEvent.click(screen.getByRole('button', { name: 'Reload the page' }))
    expect(reload).toHaveBeenCalledTimes(1)
  })
})
