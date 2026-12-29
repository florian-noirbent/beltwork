import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useDialogFocus } from '../hooks/useDialogFocus'
import { goBack } from './setUpNativeApp'

const minimizeApp = vi.hoisted(() => vi.fn(async () => undefined))
vi.mock('@capacitor/app', () => ({ App: { minimizeApp } }))
vi.mock('@capacitor/splash-screen', () => ({ SplashScreen: {} }))

function Dialog({ onClose }: { onClose: () => void }) {
  return (
    <div role="dialog" aria-modal="true" {...useDialogFocus({ isOpen: true, onClose })}>
      <button type="button">Inside</button>
    </div>
  )
}

const historyBack = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(window.history, 'back').mockImplementation(historyBack)
})

describe('goBack', () => {
  it('closes the dialog on top before it leaves the page', () => {
    const onClose = vi.fn()
    render(<Dialog onClose={onClose} />)
    goBack(true)
    expect(onClose).toHaveBeenCalledOnce()

    screen.getByText('Inside').focus()
    goBack(true)
    // A pressed control may have left the page with the focus.
    screen.getByText('Inside').blur()
    goBack(false)
    expect(onClose).toHaveBeenCalledTimes(3)
    expect(historyBack).not.toHaveBeenCalled()
    expect(minimizeApp).not.toHaveBeenCalled()
  })

  it('goes to the page before, and leaves the game open in the background on the first page', () => {
    goBack(true)
    expect(historyBack).toHaveBeenCalledOnce()
    goBack(false)
    expect(minimizeApp).toHaveBeenCalledOnce()
  })
})
