import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { buildStationStatusRow } from '../../test/fixtures/stationRows'
import { StationStatusBar } from './StationStatusBar'

describe('StationStatusBar', () => {
  it('shows the three gauges and full speed for a station within every limit', () => {
    render(<StationStatusBar status={buildStationStatusRow()} />)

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
    render(
      <StationStatusBar
        status={buildStationStatusRow({
          heat: { production_mhps: 4_460, dissipation_mhps: 3_600, factor_permille: 807 },
          efficiency_permille: 807,
          slowdown_reason: 'too_hot',
        })}
      />,
    )

    expect(screen.getByRole('meter', { name: 'Heat' })).toHaveAttribute('aria-valuenow', '100')
    expect(screen.getByText('Factories at 80.7% speed: too hot')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('warns that dry life support holds the factories at their slowest', () => {
    render(
      <StationStatusBar
        status={buildStationStatusRow({
          power: { generation_w: 80_000, demand_w: 35_000, factor_permille: 1000 },
          burned_resources: [
            { resource_key: 'water', rate_millionths_per_ms: 80, dry: true, dry_at: null },
          ],
          life_support_dry: true,
          efficiency_permille: 250,
          slowdown_reason: 'no_water',
        })}
      />,
    )

    expect(
      screen.getByText('Factories at 25% speed: life support has no water'),
    ).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('Life support is dry: bring water.')
  })

  it('alerts while storage is over capacity', () => {
    render(
      <StationStatusBar
        status={buildStationStatusRow({
          storage: { used_cm3: 64_200_000, capacity_cm3: 60_000_000, over_capacity: true },
        })}
      />,
    )

    expect(screen.getByRole('meter', { name: 'Storage' })).toHaveAttribute(
      'aria-valuetext',
      '64.2 m³ of 60 m³',
    )
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Storage over capacity: factories wait and no rig launches.',
    )
  })

  it('opens the factory speed on a tap on the heat gauge, and closes it on a tap elsewhere', () => {
    render(<StationStatusBar status={buildStationStatusRow()} />)
    const heat = screen.getByRole('button', { name: 'Factory speed' })
    const tooltip = screen.getByText('Factories at full speed')
    expect(heat).toHaveAccessibleDescription('Factories at full speed')
    expect(tooltip).toHaveClass('invisible')

    fireEvent.pointerDown(heat)
    fireEvent.click(heat)
    expect(tooltip).not.toHaveClass('invisible')
    fireEvent.pointerDown(document.body)
    expect(tooltip).toHaveClass('invisible')

    fireEvent.click(heat)
    fireEvent.keyDown(heat, { key: 'Escape' })
    expect(tooltip).toHaveClass('invisible')
  })

  it('renders nothing before the first snapshot', () => {
    const { container } = render(<StationStatusBar status={null} />)
    expect(container).toBeEmptyDOMElement()
  })
})
