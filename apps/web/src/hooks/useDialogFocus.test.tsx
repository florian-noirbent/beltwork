import { fireEvent, render, screen } from '@testing-library/react'
import { useState, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { useDialogFocus } from './useDialogFocus'

function Dialog({
  label,
  onClose,
  children,
}: {
  label: string
  onClose: () => void
  children: ReactNode
}) {
  const dialogProps = useDialogFocus<HTMLDivElement>({ isOpen: true, onClose })
  return (
    <div role="dialog" aria-label={label} {...dialogProps}>
      {children}
    </div>
  )
}

/** An opener button, and the dialog it opens, with three controls (one of them disabled). */
function Harness({ onClose = () => undefined }: { onClose?: () => void }) {
  const [isOpen, setIsOpen] = useState(false)
  const close = () => {
    onClose()
    setIsOpen(false)
  }
  return (
    <>
      <button type="button" onClick={() => setIsOpen(true)}>
        Open
      </button>
      {isOpen ? (
        <Dialog label="Test dialog" onClose={close}>
          <button type="button">First</button>
          <button type="button" disabled>
            Disabled
          </button>
          <a href="#last">Last</a>
        </Dialog>
      ) : null}
    </>
  )
}

function openDialog() {
  const opener = screen.getByRole('button', { name: 'Open' })
  opener.focus()
  fireEvent.click(opener)
  return { opener, dialog: screen.getByRole('dialog', { name: 'Test dialog' }) }
}

describe('useDialogFocus', () => {
  it('focuses the dialog when it opens, closes on Escape and gives the focus back', () => {
    const onClose = vi.fn()
    render(<Harness onClose={onClose} />)
    const { opener, dialog } = openDialog()

    expect(dialog).toHaveFocus()
    expect(dialog).toHaveAttribute('tabindex', '-1')

    fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(opener).toHaveFocus()
  })

  it('keeps Tab inside the dialog, skipping disabled controls', () => {
    render(<Harness />)
    const { dialog } = openDialog()
    const first = screen.getByRole('button', { name: 'First' })
    const last = screen.getByRole('link', { name: 'Last' })

    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true })
    expect(last).toHaveFocus()

    fireEvent.keyDown(last, { key: 'Tab' })
    expect(first).toHaveFocus()

    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true })
    expect(last).toHaveFocus()
  })

  it('lets the browser move the focus between two controls', () => {
    render(<Harness />)
    openDialog()
    const first = screen.getByRole('button', { name: 'First' })
    first.focus()

    // A Tab from a control that is neither the first nor the last is left to the browser.
    const notPrevented = fireEvent.keyDown(first, { key: 'Tab' })
    expect(notPrevented).toBe(true)
    expect(first).toHaveFocus()
  })

  it('keeps the focus on a dialog with no control', () => {
    function Empty() {
      const props = useDialogFocus<HTMLDivElement>({ isOpen: true, onClose: () => undefined })
      return <div role="dialog" aria-label="Empty" {...props} />
    }
    render(<Empty />)
    const dialog = screen.getByRole('dialog', { name: 'Empty' })

    fireEvent.keyDown(dialog, { key: 'Tab' })
    expect(dialog).toHaveFocus()
  })

  it('closes only the inner dialog when Escape is pressed in a dialog over another one', () => {
    const outerClose = vi.fn()
    const innerClose = vi.fn()
    render(
      <Dialog label="Outer" onClose={outerClose}>
        <Dialog label="Inner" onClose={innerClose}>
          <button type="button">Inside</button>
        </Dialog>
      </Dialog>,
    )

    fireEvent.keyDown(screen.getByRole('button', { name: 'Inside' }), { key: 'Escape' })
    expect(innerClose).toHaveBeenCalledTimes(1)
    expect(outerClose).not.toHaveBeenCalled()
  })

  it('takes Tab and Escape from the document once the focused control has left the page', () => {
    const onClose = vi.fn()
    function Changing() {
      const [isBuilt, setIsBuilt] = useState(false)
      return (
        <Dialog label="Slot" onClose={onClose}>
          {isBuilt ? null : (
            <button type="button" onClick={() => setIsBuilt(true)}>
              Build
            </button>
          )}
          <button type="button">Upgrade</button>
          <button type="button">Cancel</button>
        </Dialog>
      )
    }
    render(<Changing />)
    const build = screen.getByRole('button', { name: 'Build' })
    build.focus()
    fireEvent.click(build)
    // The focused button is gone, so the focus is on the body, outside the dialog.
    expect(document.body).toHaveFocus()

    expect(fireEvent.keyDown(document.body, { key: 'Tab' })).toBe(false)
    expect(screen.getByRole('button', { name: 'Upgrade' })).toHaveFocus()

    screen.getByRole<HTMLButtonElement>('button', { name: 'Upgrade' }).blur()
    fireEvent.keyDown(document.body, { key: 'Tab', shiftKey: true })
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()

    screen.getByRole<HTMLButtonElement>('button', { name: 'Cancel' }).blur()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('gives a key pressed with the focus nowhere to the dialog that opened last', () => {
    const panelClose = vi.fn()
    const summaryClose = vi.fn()
    function Two() {
      const [isSummaryOpen, setIsSummaryOpen] = useState(false)
      return (
        <>
          <Dialog label="Panel" onClose={panelClose}>
            <button type="button" onClick={() => setIsSummaryOpen(true)}>
              Panel control
            </button>
          </Dialog>
          {isSummaryOpen ? (
            <Dialog label="Summary" onClose={summaryClose}>
              <button type="button">Summary control</button>
            </Dialog>
          ) : null}
        </>
      )
    }
    render(<Two />)
    fireEvent.click(screen.getByRole('button', { name: 'Panel control' }))
    const summary = screen.getByRole('dialog', { name: 'Summary' })
    expect(summary).toHaveFocus()
    summary.blur()
    expect(document.body).toHaveFocus()

    fireEvent.keyDown(document.body, { key: 'Tab' })
    const summaryControl = screen.getByRole('button', { name: 'Summary control' })
    expect(summaryControl).toHaveFocus()
    summaryControl.blur()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(summaryClose).toHaveBeenCalledTimes(1)
    expect(panelClose).not.toHaveBeenCalled()
  })

  it('does nothing while the dialog is closed', () => {
    const onClose = vi.fn()
    function Closed() {
      const props = useDialogFocus<HTMLDivElement>({ isOpen: false, onClose })
      return (
        <div aria-label="Closed panel" {...props}>
          <button type="button">Inside</button>
        </div>
      )
    }
    render(<Closed />)
    const inside = screen.getByRole('button', { name: 'Inside' })

    expect(document.body).toHaveFocus()
    fireEvent.keyDown(inside, { key: 'Escape' })
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(onClose).not.toHaveBeenCalled()
  })
})
