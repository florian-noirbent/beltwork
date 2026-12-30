import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { buildStationStatusRow } from '../../test/fixtures/stationRows'
import { SceneAlertGlow } from './SceneAlertGlow'

const calm = buildStationStatusRow()
const dry = { ...calm, lifeSupportDry: true }
const dryAndFull = { ...dry, storage: { ...calm.storage, overCapacity: true } }

describe('SceneAlertGlow', () => {
  it('glows when a trouble starts, and not for one that was there or that ends', () => {
    const { rerender } = render(<SceneAlertGlow status={dry} />)
    expect(screen.queryByTestId('scene-alert-glow')).not.toBeInTheDocument()

    rerender(<SceneAlertGlow status={dryAndFull} />)
    const first = screen.getByTestId('scene-alert-glow')
    rerender(<SceneAlertGlow status={calm} />)
    expect(screen.getByTestId('scene-alert-glow')).toBe(first)

    rerender(<SceneAlertGlow status={dry} />)
    expect(screen.getByTestId('scene-alert-glow')).not.toBe(first)
  })
})
