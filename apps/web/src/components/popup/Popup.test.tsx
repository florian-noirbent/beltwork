import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { expectNoAxeViolations } from '../../test/axe'
import { Popup } from './Popup'
import { PopupQueueProvider } from './PopupQueueProvider'

function Closable({ title }: { title: string }) {
  const [isOpen, setIsOpen] = useState(true)
  return isOpen ? (
    <Popup title={title} onClose={() => setIsOpen(false)} closeLabel="Close it">
      <button type="button">In {title}</button>
    </Popup>
  ) : null
}

describe('Popup', () => {
  it('shows one popup at a time, in the order they came', async () => {
    const { baseElement } = render(
      <PopupQueueProvider>
        <Closable title="First" />
        <Closable title="Second" />
      </PopupQueueProvider>,
    )

    const first = screen.getByRole('dialog')
    expect(first).toHaveAccessibleName('First')
    expect(first).toHaveFocus()
    await expectNoAxeViolations(baseElement)

    fireEvent.keyDown(first, { key: 'Escape' })
    const second = screen.getByRole('dialog')
    expect(second).toHaveAccessibleName('Second')
    expect(second).toHaveFocus()

    fireEvent.click(screen.getByRole('button', { name: 'Close it' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})
