import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { StationContext } from '../../features/station/stationContext'
import { CatalogTestProvider } from '../../test/fixtures/CatalogTestProvider'
import {
  buildPlayerStation,
  buildStationContextValue,
  buildStationDrift,
} from '../../test/fixtures/stationContext'
import type { StationSnapshot } from '../../types/app'
import { StationCourseNote } from './StationCourseNote'

function renderNote(course: StationSnapshot['course']) {
  const state = buildStationContextValue({
    playerStation: buildPlayerStation({ x: 100, y: 100, course }),
    drift: buildStationDrift(),
  })
  return render(
    <MemoryRouter>
      <StationContext.Provider value={state}>
        <CatalogTestProvider>
          <StationCourseNote />
        </CatalogTestProvider>
      </StationContext.Provider>
    </MemoryRouter>,
  )
}

const course = { to: { x: 108, y: 100 }, speedUnitsPerHour: 4 }

describe('StationCourseNote', () => {
  it('tells when the station parks, and links to the map', () => {
    renderNote({ ...course, startedAt: Date.now() })
    expect(screen.getByRole('link', { name: /^Parks in / })).toHaveAttribute('href', '/map')
  })

  it('names what a waiting station lacks', () => {
    renderNote({ ...course, startedAt: null })
    expect(screen.getByRole('link', { name: 'Waits for Water Ice to drift on' })).toBeVisible()
  })

  it('shows nothing for a parked station', () => {
    expect(renderNote(null).container).toBeEmptyDOMElement()
  })
})
