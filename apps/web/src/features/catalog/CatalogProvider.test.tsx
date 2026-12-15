import { apiRoutes } from '@beltwork/contracts'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import {
  buildCatalogResponse,
  requestErrorResponse,
  routeResponse,
} from '../../test/fixtures/apiResponses'
import { CatalogProvider } from './CatalogProvider'
import { useCatalog } from './useCatalog'

/** Prints the name of the `water` resource, read with `useCatalog`. */
function WaterName() {
  return <p>{useCatalog().resources.name('water')}</p>
}

function catalogResponse() {
  return routeResponse(apiRoutes.catalog.getCatalog, 200, buildCatalogResponse())
}

describe('CatalogProvider', () => {
  it('shows a status while loading, then its children with the catalog', async () => {
    vi.spyOn(window, 'fetch').mockResolvedValue(catalogResponse())

    render(
      <CatalogProvider>
        <WaterName />
      </CatalogProvider>,
    )

    expect(screen.getByRole('status')).toHaveTextContent('Loading game catalog...')
    expect(await screen.findByText('Water Ice')).toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('shows the failure without its children, and loads again on retry', async () => {
    const fetchSpy = vi
      .spyOn(window, 'fetch')
      .mockResolvedValueOnce(requestErrorResponse(500, { error: 'internal_error' }))
      .mockResolvedValueOnce(catalogResponse())

    render(
      <CatalogProvider>
        <WaterName />
      </CatalogProvider>,
    )

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The game catalog could not be loaded.',
    )
    expect(screen.queryByText('Water Ice')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))

    expect(screen.getByRole('status')).toBeInTheDocument()
    expect(await screen.findByText('Water Ice')).toBeInTheDocument()
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })
})

describe('useCatalog', () => {
  it('throws outside CatalogProvider', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => render(<WaterName />)).toThrow('useCatalog must be used within CatalogProvider')
  })
})
