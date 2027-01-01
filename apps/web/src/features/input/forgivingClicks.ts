import { MOUSE_SLIP_PX } from './pointerSlip'

const CONTROL_SELECTOR = 'a[href], button, summary'

type Press = { control: HTMLElement; x: number; y: number }

/**
 * Lets a mouse move a little during a click on any link or button of the page. By itself, a browser
 * loses such a click in two ways: it starts to drag a link or an image after a few pixels, and it
 * gives the click to the container when the release is just outside the control.
 *
 * It follows the mouse only: a browser has its own tolerance for a finger, which also scrolls.
 */
export function forgiveSlippedClicks(): () => void {
  let press: Press | null = null
  /** The control whose click the browser is about to give to its container. */
  let slippedFrom: HTMLElement | null = null

  function onDragStart(event: DragEvent) {
    // The target is a text node when the player drags selected text.
    if (event.target instanceof Element && event.target.closest('a, img') !== null) {
      event.preventDefault()
    }
  }

  function onPointerDown(event: PointerEvent) {
    press = null
    if (event.pointerType !== 'mouse' || event.button !== 0 || !(event.target instanceof Element)) {
      return
    }
    const control = event.target.closest<HTMLElement>(CONTROL_SELECTOR)
    if (control !== null) {
      press = { control, x: event.clientX, y: event.clientY }
    }
  }

  /** The control may no longer be under the pointer. */
  function onScroll() {
    press = null
  }

  function onMouseUp(event: MouseEvent) {
    if (press === null || event.button !== 0) {
      return
    }
    const { control, x, y } = press
    press = null
    const isInside = event.target instanceof Node && control.contains(event.target)
    if (isInside || Math.hypot(event.clientX - x, event.clientY - y) > MOUSE_SLIP_PX) {
      return
    }

    slippedFrom = control
    // The click of the browser follows in this same task. Where none does, the control still gets its
    // own one.
    setTimeout(() => clickSlipped(event))
  }

  function clickSlipped(source: MouseEvent) {
    const control = slippedFrom
    slippedFrom = null
    if (control === null || !control.isConnected || control.matches(':disabled')) {
      return
    }
    const { clientX, clientY, ctrlKey, metaKey, shiftKey, altKey } = source
    control.dispatchEvent(
      new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        composed: true,
        detail: 1,
        clientX,
        clientY,
        ctrlKey,
        metaKey,
        shiftKey,
        altKey,
      }),
    )
  }

  function onClick(event: MouseEvent) {
    if (slippedFrom !== null) {
      event.preventDefault()
      event.stopImmediatePropagation()
      clickSlipped(event)
    }
  }

  // On the window and before every other listener, so that no part of the page sees the click that
  // is replaced.
  window.addEventListener('dragstart', onDragStart)
  window.addEventListener('pointerdown', onPointerDown, true)
  window.addEventListener('scroll', onScroll, true)
  window.addEventListener('mouseup', onMouseUp, true)
  window.addEventListener('click', onClick, true)
  return () => {
    window.removeEventListener('dragstart', onDragStart)
    window.removeEventListener('pointerdown', onPointerDown, true)
    window.removeEventListener('scroll', onScroll, true)
    window.removeEventListener('mouseup', onMouseUp, true)
    window.removeEventListener('click', onClick, true)
  }
}
