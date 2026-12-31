import type { TouchEvent } from 'react'

/**
 * For the `touchend` of a canvas whose `pointerup` opens a panel. The browser sends the click of a
 * tap after both, to what lies under the finger by then: the backdrop, which would close the panel
 * at once, or a button in it. So that click is cancelled, unless it still goes to the canvas.
 */
export function keepTapOnCanvas(event: TouchEvent<HTMLCanvasElement>) {
  const touch = event.changedTouches[0]
  if (document.elementFromPoint(touch.clientX, touch.clientY) !== event.currentTarget) {
    event.preventDefault()
  }
}
