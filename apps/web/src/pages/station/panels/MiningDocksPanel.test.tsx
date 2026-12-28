import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { buildStationPanelContext } from '../../../test/fixtures/stationRows'
import type { ActiveMiningOperationRow } from '../../../types/app'
import { MiningDocksPanel } from './MiningDocksPanel'
import type { BuildingPanelData } from './types'

const docks: BuildingPanelData = {
  buildingId: 'building-1',
  buildingType: 'mining_docks',
  buildingName: 'Mining Docks',
  slotIndex: 1,
  level: 2,
  status: 'idle',
  upgradeStartedAt: null,
  upgradeFinishAt: null,
  nextLevel: null,
  factoryJob: null,
}

const NOW = Date.parse('2026-03-11T12:01:00.000Z')

function operation(overrides: Partial<ActiveMiningOperationRow>): ActiveMiningOperationRow {
  return {
    id: 'aaaaaaaa-0000-4000-8000-000000000001',
    asteroidId: 'ast-1',
    status: 'flying_to_destination',
    startedAt: '2026-03-11T12:00:00.000Z',
    phaseStartedAt: '2026-03-11T12:00:00.000Z',
    phaseFinishAt: '2026-03-11T12:04:00.000Z',
    returnOriginProgress: null,
    quantity: 0,
    quantityTarget: 120,
    cargoCapacity: 600,
    estimatedAsteroidRemainingUnits: 1000,
    asteroidRemainingUnitsAtLaunch: 880,
    miningRateUnitsPerMin: 60,
    travelMs: 240_000,
    ...overrides,
  }
}

describe('MiningDocksPanel', () => {
  it('lists each rig out with its phase, its cargo and when it arrives', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    const context = buildStationPanelContext({
      miningRigCapacity: 3,
      activeMiningOperations: [
        operation({}),
        operation({
          id: 'bbbbbbbb-0000-4000-8000-000000000002',
          status: 'returning',
          startedAt: '2026-03-11T12:00:30.000Z',
          phaseStartedAt: '2026-03-11T12:00:30.000Z',
          phaseFinishAt: '2026-03-11T12:02:00.000Z',
          returnOriginProgress: 1,
          quantity: 90,
          quantityTarget: 90,
        }),
      ],
    })
    render(<MiningDocksPanel data={docks} context={context} />)

    expect(screen.getByText('Active rigs: 2/3')).toBeInTheDocument()
    expect(screen.getByText('Docked: 1')).toBeInTheDocument()
    expect(screen.getByText('Flying toward destination')).toBeInTheDocument()
    expect(screen.getByText('Cargo: 0/600')).toBeInTheDocument()
    expect(screen.getByText(/^Reaches the asteroid in 3 min \(/)).toBeInTheDocument()
    expect(screen.getByText(/^Home in 9 min \(/)).toBeInTheDocument()
    expect(screen.getByText('Returning')).toBeInTheDocument()
    expect(screen.getByText('Cargo: 90/600')).toBeInTheDocument()
    expect(screen.getByText(/^Home in 1 min \(/)).toBeInTheDocument()

    fireEvent.click(screen.getAllByRole('button', { name: 'Recall' })[0])
    expect(context.onRecallMiningOperation).toHaveBeenCalledWith(
      'aaaaaaaa-0000-4000-8000-000000000001',
    )
  })

  it('lists the trips that wait for a rig, with their cancel', () => {
    const context = buildStationPanelContext({
      activeMiningOperations: [operation({})],
      miningQueue: { capacity: 1, trips: [{ id: 'trip-1', position: 1, asteroidId: 'ast-2' }] },
    })
    render(<MiningDocksPanel data={docks} context={context} />)

    expect(screen.getByText('Asteroid: ast-2')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel waiting trip 1' }))
    expect(context.onCancelWaitingTrip).toHaveBeenCalledWith('trip-1')
  })

  it('says when no rig is out', () => {
    render(
      <MiningDocksPanel
        data={docks}
        context={buildStationPanelContext({ miningRigCapacity: 1 })}
      />,
    )

    expect(screen.getByText('No active mining operations.')).toBeInTheDocument()
    expect(screen.getByText('Docked: 1')).toBeInTheDocument()
  })
})
