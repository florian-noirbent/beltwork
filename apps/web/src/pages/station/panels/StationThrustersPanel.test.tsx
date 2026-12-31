import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { StationContext } from '../../../features/station/stationContext'
import { CatalogTestProvider } from '../../../test/fixtures/CatalogTestProvider'
import {
  buildPlayerStation,
  buildStationContextValue,
  buildStationDrift,
} from '../../../test/fixtures/stationContext'
import { buildStationPanelContext } from '../../../test/fixtures/stationRows'
import type { StationDrift, StationSnapshot } from '../../../types/app'
import { StationThrustersPanel } from './StationThrustersPanel'

function renderPanel(
  level: number,
  drift: StationDrift | null,
  course: StationSnapshot['course'] = null,
) {
  render(
    <StationContext.Provider
      value={buildStationContextValue({ playerStation: buildPlayerStation({ course }), drift })}
    >
      <CatalogTestProvider>
        <StationThrustersPanel
          data={{
            buildingId: 'building-1',
            buildingType: 'station_thrusters',
            buildingName: 'Station Thrusters',
            slotIndex: 10,
            level,
            status: level === 0 ? 'constructing' : 'idle',
            upgradeStartedAt: null,
            upgradeFinishAt: null,
            nextLevel: null,
            factoryJob: null,
          }}
          context={buildStationPanelContext()}
        />
      </CatalogTestProvider>
    </StationContext.Provider>,
  )
  return within(screen.getByRole('region', { name: 'How to move your station' }))
}

describe('StationThrustersPanel', () => {
  it('explains the drag on the map, with what the way takes', () => {
    const guide = renderPanel(1, buildStationDrift({ speedUnitsPerHour: 4, reachUnits: 672 }))
    expect(guide.getAllByRole('listitem')).toHaveLength(3)
    expect(guide.getByText(/drag it to where you want to go/)).toBeVisible()
    expect(guide.getByText('4 units per hour')).toBeVisible()
    expect(guide.getByText('672 units at a time')).toBeVisible()
    expect(guide.getByText('3.6 per hour while it moves')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Go to Map' })).toBeVisible()
  })

  it('tells what a station without water waits for', () => {
    const course = { to: { x: 2_300, y: 2_000 }, speedUnitsPerHour: 4, startedAt: null }
    const guide = renderPanel(1, buildStationDrift(), course)
    expect(guide.getByText('Waits for Water Ice to drift on.')).toBeVisible()
    expect(guide.getByText(/Without water it waits where it is/)).toBeVisible()
  })

  it('explains it during the construction too, and says that it has to finish first', () => {
    const guide = renderPanel(0, null)
    expect(guide.getAllByRole('listitem')).toHaveLength(3)
    expect(guide.getByText('You can do this once the construction is finished.')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Go to Map' })).not.toBeInTheDocument()
  })
})
