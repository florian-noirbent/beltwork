import { act, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { MiningOperationCard } from './MiningOperationCard'

describe('MiningOperationCard', () => {
  it('shows the units the launch left and interpolated cargo while mining', () => {
    vi.useFakeTimers()
    vi.setSystemTime(Date.parse('2026-03-11T12:00:05.000Z'))
    render(
      <ul>
        <MiningOperationCard
          operation={{
            id: 'op-1',
            asteroidId: 'ast-1',
            status: 'mining',
            startedAt: '2026-03-11T12:00:00.000Z',
            phaseStartedAt: '2026-03-11T12:00:00.000Z',
            phaseFinishAt: '2026-03-11T12:00:10.000Z',
            returnOriginProgress: null,
            quantity: 0,
            quantityTarget: 100,
            cargoCapacity: 500,
            estimatedAsteroidRemainingUnits: 1000,
            asteroidRemainingUnitsAtLaunch: 900,
            miningRateUnitsPerMin: 75.21,
            travelMs: 300_000,
          }}
          isActionPending={false}
          onRecall={vi.fn()}
        />
      </ul>,
    )

    expect(screen.getByText('Cargo: 50/500')).toBeInTheDocument()
    // The rate the launch fixed.
    expect(screen.getByText('Mining rate: 75.21 units/min')).toBeInTheDocument()
    // The haul left the asteroid at launch, so mining does not lower the units shown.
    expect(screen.getByText('Units left after launch: 900')).toBeInTheDocument()
    expect(screen.queryByText(/Real remaining units/i)).not.toBeInTheDocument()
    // The end of the mining, then the flight home of 5 minutes.
    expect(screen.getByText(/^Done mining in 5 s \(/)).toBeInTheDocument()
    expect(screen.getByText(/^Home in 5 min 5 s \(/)).toBeInTheDocument()

    act(() => {
      vi.advanceTimersByTime(2_000)
    })
    expect(screen.getByText('Cargo: 70/500')).toBeInTheDocument()
  })

  it('dates the arrival at the asteroid and the return home of a rig flying out', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.parse('2026-03-11T12:01:00.000Z'))
    render(
      <ul>
        <MiningOperationCard
          operation={{
            id: 'op-2',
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
          }}
          isActionPending={false}
          onRecall={vi.fn()}
        />
      </ul>,
    )

    expect(screen.getByText('Flying toward destination')).toBeInTheDocument()
    expect(screen.getByText('Cargo: 0/600')).toBeInTheDocument()
    expect(screen.getByText(/^Reaches the asteroid in 3 min \(/)).toBeInTheDocument()
    // 3 minutes out, 2 minutes of mining (120 units at 60 per minute), 4 minutes back.
    expect(screen.getByText(/^Home in 9 min \(/)).toBeInTheDocument()
  })

  it('dates only the return home of a rig flying home', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.parse('2026-03-11T12:03:30.000Z'))
    render(
      <ul>
        <MiningOperationCard
          operation={{
            id: 'op-3',
            asteroidId: 'ast-1',
            status: 'returning',
            startedAt: '2026-03-11T12:00:00.000Z',
            phaseStartedAt: '2026-03-11T12:00:00.000Z',
            phaseFinishAt: '2026-03-11T12:04:00.000Z',
            returnOriginProgress: 1,
            quantity: 120,
            quantityTarget: 120,
            cargoCapacity: 600,
            estimatedAsteroidRemainingUnits: 1000,
            asteroidRemainingUnitsAtLaunch: 880,
            miningRateUnitsPerMin: 60,
            travelMs: 240_000,
          }}
          isActionPending={false}
          onRecall={vi.fn()}
        />
      </ul>,
    )

    expect(screen.getByText(/^Home in 30 s \(/)).toBeInTheDocument()
    expect(screen.queryByText(/^Reaches the asteroid|^Done mining/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Recall' })).toBeDisabled()
  })
})
