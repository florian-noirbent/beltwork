/**
 * How far a pointer may move between the press and the release, in CSS pixels, and still click. A
 * hand that trembles moves a mouse by more than the 3 to 5 pixels after which most software drags.
 * Above it, moving away still takes a press back (WCAG 2.5.2).
 */
export const MOUSE_SLIP_PX = 10
const TOUCH_SLIP_PX = 12

export function pointerSlipPx(pointerType: string): number {
  return pointerType === 'touch' ? TOUCH_SLIP_PX : MOUSE_SLIP_PX
}
