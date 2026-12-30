import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { areEffectsReduced, setEffectsReduced } from '../../features/effects/motionPreference'
import { expectNoAxeViolations } from '../../test/axe'
import { EffectsSettings } from './EffectsSettings'

describe('EffectsSettings', () => {
  afterEach(() => setEffectsReduced(false))

  it('turns the effects down and up again', async () => {
    const { container } = render(<EffectsSettings />)

    fireEvent.click(screen.getByRole('button', { name: 'Reduce visual effects' }))
    expect(areEffectsReduced()).toBe(true)
    await expectNoAxeViolations(container)

    fireEvent.click(screen.getByRole('button', { name: 'Turn visual effects on' }))
    expect(areEffectsReduced()).toBe(false)
  })
})
