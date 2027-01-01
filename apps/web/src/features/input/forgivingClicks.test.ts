import { fireEvent } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { forgiveSlippedClicks } from './forgivingClicks'

const onButton = vi.fn()
const onContainer = vi.fn()
let stop: () => void
let container: HTMLElement
let button: HTMLButtonElement

beforeEach(() => {
  vi.useFakeTimers()
  onButton.mockReset()
  onContainer.mockReset()
  document.body.innerHTML =
    '<div><button><span>Build</span></button><a href="#map"><img alt="" /></a><p>Text</p></div>'
  container = document.querySelector('div')!
  button = document.querySelector('button')!
  button.addEventListener('click', onButton)
  container.addEventListener('click', onContainer)
  stop = forgiveSlippedClicks()
})

afterEach(() => {
  stop()
  vi.useRealTimers()
  document.body.innerHTML = ''
})

/** The events of a browser for a press in the button that ends on the container. */
function slipOffButton(movedPx: number, options: { pointerType?: string; button?: number } = {}) {
  const { pointerType = 'mouse', button: mouseButton = 0 } = options
  const pressed = button.querySelector('span')!
  const start = { clientX: 50, clientY: 50, button: mouseButton }
  const end = { clientX: 50, clientY: 50 + movedPx, button: mouseButton }
  fireEvent.pointerDown(pressed, { ...start, pointerType })
  fireEvent.mouseUp(container, end)
  fireEvent.click(container, end)
  vi.runAllTimers()
}

describe('forgiveSlippedClicks', () => {
  it('clicks the pressed button, once, when the release is just outside it', () => {
    slipOffButton(10)

    expect(onButton).toHaveBeenCalledOnce()
    // By the click that bubbles from the button, and not by the one of the browser.
    expect(onContainer).toHaveBeenCalledOnce()
    expect(onContainer.mock.calls[0][0].target).toBe(button)
  })

  it('clicks the button in a browser that sends no click to the container', () => {
    fireEvent.pointerDown(button, { pointerType: 'mouse', button: 0 })
    fireEvent.mouseUp(container)
    vi.runAllTimers()

    expect(onButton).toHaveBeenCalledOnce()
  })

  it('keeps the modifier keys, which open a link in a new tab', () => {
    fireEvent.pointerDown(button, { pointerType: 'mouse', button: 0 })
    fireEvent.mouseUp(container, { ctrlKey: true })
    vi.runAllTimers()

    expect(onButton.mock.calls[0][0].ctrlKey).toBe(true)
  })

  it('lets a press be taken back by moving further away', () => {
    slipOffButton(11)

    expect(onButton).not.toHaveBeenCalled()
  })

  it('does not click a button that was scrolled away from the pointer', () => {
    fireEvent.pointerDown(button, { pointerType: 'mouse', button: 0 })
    fireEvent.scroll(container)
    fireEvent.mouseUp(container)
    vi.runAllTimers()

    expect(onButton).not.toHaveBeenCalled()
  })

  it('leaves a click that ends on the button to the browser', () => {
    fireEvent.pointerDown(button, { pointerType: 'mouse', button: 0 })
    fireEvent.mouseUp(button)
    fireEvent.click(button)
    vi.runAllTimers()

    expect(onButton).toHaveBeenCalledOnce()
  })

  it.each([{ pointerType: 'touch' }, { button: 2 }])('leaves %o alone', (options) => {
    slipOffButton(5, options)

    expect(onButton).not.toHaveBeenCalled()
  })

  it('does not click a button that was disabled or removed meanwhile', () => {
    button.disabled = true
    slipOffButton(5)
    button.disabled = false
    fireEvent.pointerDown(button, { pointerType: 'mouse', button: 0 })
    button.remove()
    fireEvent.mouseUp(container)
    vi.runAllTimers()

    expect(onButton).not.toHaveBeenCalled()
  })

  it('keeps links and images from being dragged, and leaves selected text alone', () => {
    // `fireEvent` answers false when the default action is prevented.
    expect(fireEvent.dragStart(document.querySelector('a')!)).toBe(false)
    expect(fireEvent.dragStart(document.querySelector('img')!)).toBe(false)
    expect(fireEvent.dragStart(document.querySelector('p')!.firstChild!)).toBe(true)
  })
})
