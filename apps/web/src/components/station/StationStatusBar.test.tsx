import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { buildStationStatusRow } from '../../test/fixtures/stationRows'
import type { StationStatusRow } from '../../types/app'
import { StationStatusBar } from './StationStatusBar'

function renderBar(status: StationStatusRow | null, onOpenStorage = vi.fn()) {
  return render(<StationStatusBar status={status} onOpenStorage={onOpenStorage} />, {
    wrapper: MemoryRouter,
  })
}

describe('StationStatusBar', () => {
  it('shows the three gauges and full speed for a station within every limit', () => {
    renderBar(buildStationStatusRow())

    expect(screen.getByRole('meter', { name: 'Power' })).toHaveAttribute(
      'aria-valuetext',
      '35 kW of 120 kW',
    )
    expect(screen.getByRole('meter', { name: 'Heat' })).toHaveAttribute('aria-valuenow', '75')
    expect(screen.getByRole('meter', { name: 'Storage' })).toHaveAttribute(
      'aria-valuetext',
      '15 m³ of 60 m³',
    )
    expect(screen.getByText('Factories at full speed')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('names the reason a throttled station runs slower', () => {
    renderBar(
      buildStationStatusRow({
        heat: { production_mhps: 4_460, dissipation_mhps: 3_600, factor_permille: 807 },
        efficiency_permille: 807,
        slowdown_reason: 'too_hot',
      }),
    )

    expect(screen.getByRole('meter', { name: 'Heat' })).toHaveAttribute('aria-valuenow', '100')
    expect(screen.getByText('Factories at 80.7% speed: too hot')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('warns that dry life support holds the factories at their slowest', () => {
    renderBar(
      buildStationStatusRow({
        power: { generation_w: 80_000, demand_w: 35_000, factor_permille: 1000 },
        burned_resources: [
          { resource_key: 'water', rate_millionths_per_ms: 80, dry: true, dry_at: null },
        ],
        life_support_dry: true,
        efficiency_permille: 250,
        slowdown_reason: 'no_water',
      }),
    )

    expect(
      screen.getByText('Factories at 25% speed: life support has no water'),
    ).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('Life support is dry: bring water.')
  })

  it('alerts while storage is over capacity', () => {
    renderBar(
      buildStationStatusRow({
        storage: { used_cm3: 64_200_000, capacity_cm3: 60_000_000, over_capacity: true },
      }),
    )

    expect(screen.getByRole('meter', { name: 'Storage' })).toHaveAttribute(
      'aria-valuetext',
      '64.2 m³ of 60 m³',
    )
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Storage over capacity: factories wait and no rig launches.',
    )
  })

  it('opens the building each gauge is about, and tells the factory speed on heat', () => {
    const onOpenStorage = vi.fn()
    renderBar(buildStationStatusRow(), onOpenStorage)

    expect(screen.getByRole('link', { name: 'Open the fusion reactor' })).toHaveAttribute(
      'href',
      '/station?building=fusion_reactor',
    )
    expect(screen.getByRole('link', { name: 'Open the radiators' })).toHaveAttribute(
      'href',
      '/station?building=radiators',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Open the storage' }))
    expect(onOpenStorage).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Factories at full speed')).toHaveClass('invisible')
  })

  it('renders nothing before the first snapshot', () => {
    const { container } = renderBar(null)
    expect(container).toBeEmptyDOMElement()
  })
})
