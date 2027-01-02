import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { StationGauge } from './stationStatusModel'
import { StatusGauge } from './StatusGauge'

const gauge = (fill: number, tone: StationGauge['tone']): StationGauge => ({
  id: 'storage',
  name: 'Storage',
  fill,
  tone,
  text: `${fill * 60} m³ of 60 m³`,
  shortText: `${fill * 60} / 60 m³`,
})
const changedPart = () => screen.getByRole('meter').children.item(1)

describe('StatusGauge', () => {
  it('shows no change at first', () => {
    const { container } = render(<StatusGauge gauge={gauge(0.95, 'alert')} />)

    expect(changedPart()).toBeNull()
    expect(container.firstElementChild).not.toHaveClass('animate-gauge-alert')
  })

  it('flashes the part that was gained or lost', () => {
    const { rerender } = render(<StatusGauge gauge={gauge(0.25, 'ok')} />)

    rerender(<StatusGauge gauge={gauge(0.6, 'ok')} />)
    expect(changedPart()).toHaveStyle({ left: '25%', width: '35%' })

    rerender(<StatusGauge gauge={gauge(0.5, 'ok')} />)
    expect(changedPart()).toHaveStyle({ left: '50%', width: '10%' })
  })

  it('pulses when it gets worse, and not when it gets better', () => {
    const { container, rerender } = render(<StatusGauge gauge={gauge(0.9, 'warning')} />)

    rerender(<StatusGauge gauge={gauge(0.5, 'ok')} />)
    expect(container.firstElementChild).not.toHaveClass('animate-gauge-alert')

    rerender(<StatusGauge gauge={gauge(0.9, 'warning')} />)
    expect(container.firstElementChild).toHaveClass('animate-gauge-alert')
  })
})
