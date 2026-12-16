import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type RefObject } from 'react'

/**
 * Elements that take the keyboard focus in the order of the document. An element that is
 * disabled, or that a negative `tabindex` takes out of the order, is left out.
 */
const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

type DialogFocusOptions = {
  /** Whether the dialog is shown. The hook does nothing while it is not. */
  isOpen: boolean
  /** Closes the dialog. The hook calls it when the player presses Escape inside the dialog. */
  onClose: () => void
}

/** What the dialog element spreads on itself: the ref the hook reads, and the keyboard handling. */
export type DialogFocusProps<T extends HTMLElement> = {
  ref: RefObject<T | null>
  tabIndex: -1
  onKeyDown: (event: KeyboardEvent<T>) => void
}

/**
 * The open dialogs, in the order they opened. The last one is the dialog on top, which alone takes
 * a key pressed while the focus is nowhere (see `useDialogFocus`).
 */
const openDialogs: HTMLElement[] = []

/**
 * The keyboard behaviour of a dialog (roadmap item `P8-03`), for the "While you were away" dialog,
 * the side panels of the map and the station and the menu drawer of the shell:
 *
 * - When the dialog opens, the focus moves to the dialog element itself, so a screen reader reads
 *   its label first and the next Tab reaches its first control.
 * - Tab and Shift+Tab cycle through the dialog's controls and never leave it.
 * - Escape closes it. The key is handled on the dialog element and does not reach an outer
 *   dialog, so a dialog over another one closes alone.
 * - When the control that had the focus leaves the page (a Build button whose panel changes once
 *   the building is placed), the browser leaves the focus on the body, outside the dialog. The
 *   dialog on top then takes the next Tab or Escape from the document: Tab goes to its first
 *   control (Shift+Tab to its last), and Escape closes it.
 * - When it closes, the focus returns to the element that had it before, when that element is
 *   still in the page (a control the player used to open the dialog).
 *
 * The element that spreads the returned props needs no `tabIndex` of its own: the props give it
 * `-1`, so the hook can focus it while Tab skips it.
 *
 * @param options Whether the dialog is open, and how to close it.
 * @returns Props for the dialog element.
 */
export function useDialogFocus<T extends HTMLElement>({
  isOpen,
  onClose,
}: DialogFocusOptions): DialogFocusProps<T> {
  const ref = useRef<T | null>(null)
  const previousFocusRef = useRef<Element | null>(null)
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  // A layout effect moves the focus in the commit that shows the dialog, before the browser
  // paints it, so no frame shows the dialog without the focus and no key reaches the page behind.
  useLayoutEffect(() => {
    if (isOpen) {
      previousFocusRef.current = document.activeElement
      ref.current?.focus()
    }
  }, [isOpen])

  // The focus goes back in a passive effect: React restores the focus it saw before a commit once
  // the commit's DOM changes are done, which would undo a focus moved by a layout effect cleanup.
  useEffect(() => {
    if (!isOpen) {
      return
    }
    return () => {
      const previousFocus = previousFocusRef.current
      previousFocusRef.current = null
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus()
      }
    }
  }, [isOpen])

  // While the focus is on no element, a key reaches the document and not the dialog element, so
  // the dialog on top listens there too.
  useEffect(() => {
    const container = ref.current
    if (!isOpen || container === null) {
      return
    }
    openDialogs.push(container)
    function onDocumentKeyDown(event: globalThis.KeyboardEvent) {
      const active = document.activeElement
      const isFocusLost = active === null || active === document.body
      if (!isFocusLost || openDialogs[openDialogs.length - 1] !== container) {
        return
      }
      if (event.key === 'Escape') {
        onCloseRef.current()
      } else if (event.key === 'Tab') {
        keepTabInside(event, container)
      }
    }
    document.addEventListener('keydown', onDocumentKeyDown)
    return () => {
      document.removeEventListener('keydown', onDocumentKeyDown)
      openDialogs.splice(openDialogs.indexOf(container), 1)
    }
  }, [isOpen])

  function onKeyDown(event: KeyboardEvent<T>) {
    if (!isOpen) {
      return
    }
    if (event.key === 'Escape') {
      event.stopPropagation()
      onClose()
      return
    }
    if (event.key === 'Tab' && ref.current !== null) {
      keepTabInside(event, ref.current)
    }
  }

  return { ref, tabIndex: -1, onKeyDown }
}

/**
 * Moves the focus from the last control (or from outside the dialog) to the first one on Tab, and
 * from the first one (or the dialog element, or outside the dialog) to the last one on Shift+Tab.
 * Between them the browser moves it as usual.
 */
function keepTabInside(
  event: Pick<globalThis.KeyboardEvent, 'shiftKey' | 'preventDefault'>,
  container: HTMLElement,
) {
  const focusable = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
  const first = focusable[0]
  const last = focusable[focusable.length - 1]
  if (first === undefined || last === undefined) {
    event.preventDefault()
    container.focus()
    return
  }
  const active = document.activeElement
  const isOutside = !container.contains(active)
  if (event.shiftKey && (active === first || active === container || isOutside)) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && (active === last || isOutside)) {
    event.preventDefault()
    first.focus()
  }
}
