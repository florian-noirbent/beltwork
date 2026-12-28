import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { expectNoAxeViolations } from '../../test/axe'
import { WaitingRigNote } from './WaitingRigNote'

const camera = { scale: 0.5, offsetX: 10, offsetY: 20 }

function renderNote(count: number) {
  return render(<WaitingRigNote count={count} camera={camera} />, { wrapper: MemoryRouter })
}

describe('WaitingRigNote', () => {
  it('opens on a tap with a link to the map, and closes on a tap elsewhere', async () => {
    const { container } = renderNote(1)
    const button = screen.getByRole('button', { name: 'Mining rig waiting for assignment' })
    const note = screen.getByText('Mining rig waiting for assignment')
    expect(note).toHaveClass('invisible')

    fireEvent.click(button)
    expect(note).not.toHaveClass('invisible')
    expect(screen.getByRole('link', { name: 'Open the map' })).toHaveAttribute('href', '/map')
    await expectNoAxeViolations(container)

    fireEvent.pointerDown(document.body)
    expect(note).toHaveClass('invisible')
  })

  it('counts the rigs, and shows nothing while all of them are out', () => {
    const { unmount } = renderNote(2)
    expect(
      screen.getByRole('button', { name: '2 mining rigs waiting for assignment' }),
    ).toBeInTheDocument()
    unmount()

    expect(renderNote(0).container).toBeEmptyDOMElement()
  })
})
