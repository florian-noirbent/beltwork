import { fireEvent, render, screen } from '@testing-library/react'
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { expectNoAxeViolations } from '../../test/axe'
import { ErrorBoundary } from './ErrorBoundary'
import { AppErrorBoundary, RouteErrorBoundary } from './RouteErrorBoundary'

/** Whether `Flaky` throws on its next render. */
let shouldThrow = true

function Flaky({ name }: { name: string }) {
  if (shouldThrow) {
    throw new Error(`${name} failed`)
  }
  return <p>{name} content</p>
}

/** Two shell pages behind route boundaries, with a link between them, as `App` builds them. */
function renderShell(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <nav>
        <Link to="/market">Market</Link>
        <Link to="/station">Station</Link>
      </nav>
      <Routes>
        <Route
          path="/market"
          element={
            <RouteErrorBoundary pageName="market" homePath="/station">
              <Flaky name="Market" />
            </RouteErrorBoundary>
          }
        />
        <Route
          path="/station"
          element={
            <RouteErrorBoundary pageName="station" homePath="/station">
              <p>Station content</p>
            </RouteErrorBoundary>
          }
        />
      </Routes>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  shouldThrow = true
  // React reports each caught render error on the console; the tests assert on the fallback.
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

describe('ErrorBoundary', () => {
  it('reports the error it catches and renders the fallback', () => {
    const onError = vi.fn()
    render(
      <ErrorBoundary onError={onError} fallback={() => <p>Fallback</p>}>
        <Flaky name="Child" />
      </ErrorBoundary>,
    )

    expect(screen.getByText('Fallback')).toBeInTheDocument()
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Child failed' }),
      expect.anything(),
    )
  })

  it('renders the children again when the reset key changes', () => {
    const { rerender } = render(
      <ErrorBoundary resetKey="a" fallback={() => <p>Fallback</p>}>
        <Flaky name="Child" />
      </ErrorBoundary>,
    )
    expect(screen.getByText('Fallback')).toBeInTheDocument()

    shouldThrow = false
    rerender(
      <ErrorBoundary resetKey="a" fallback={() => <p>Fallback</p>}>
        <Flaky name="Child" />
      </ErrorBoundary>,
    )
    expect(screen.getByText('Fallback')).toBeInTheDocument()

    rerender(
      <ErrorBoundary resetKey="b" fallback={() => <p>Fallback</p>}>
        <Flaky name="Child" />
      </ErrorBoundary>,
    )
    expect(screen.getByText('Child content')).toBeInTheDocument()
  })
})

describe('RouteErrorBoundary', () => {
  it('shows the failure in place of the page, keeps the shell, and tries again', async () => {
    const { container } = renderShell('/market')

    expect(screen.getByRole('alert')).toHaveTextContent('The market page could not be displayed.')
    expect(screen.getByRole('link', { name: 'Market' })).toBeInTheDocument()
    await expectNoAxeViolations(container)

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(screen.getByRole('alert')).toBeInTheDocument()

    shouldThrow = false
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(screen.getByText('Market content')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('clears the failure when the player opens another page', () => {
    renderShell('/market')
    expect(screen.getByRole('alert')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('link', { name: 'Back to the station' }))
    expect(screen.getByText('Station content')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    shouldThrow = false
    fireEvent.click(screen.getByRole('link', { name: 'Market' }))
    expect(screen.getByText('Market content')).toBeInTheDocument()
  })

  it('shows no link back to the page that failed', () => {
    render(
      <MemoryRouter initialEntries={['/station/storage']}>
        <RouteErrorBoundary pageName="station" homePath="/station">
          <Flaky name="Station" />
        </RouteErrorBoundary>
      </MemoryRouter>,
    )

    expect(screen.getByRole('alert')).toHaveTextContent('The station page could not be displayed.')
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })
})

describe('AppErrorBoundary', () => {
  it('offers a reload when the shell itself fails', async () => {
    const reload = vi.fn()
    vi.stubGlobal('location', { ...window.location, reload })
    const { container } = render(
      <AppErrorBoundary>
        <Flaky name="Shell" />
      </AppErrorBoundary>,
    )

    expect(screen.getByRole('alert')).toHaveTextContent('Beltwork could not be displayed.')
    await expectNoAxeViolations(container)
    fireEvent.click(screen.getByRole('button', { name: 'Reload the page' }))
    expect(reload).toHaveBeenCalledTimes(1)
  })
})
