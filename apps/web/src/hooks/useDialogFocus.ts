import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type RefObject } from 'react'

/** A disabled element, or one with a negative `tabindex`, is left out. */
const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

type DialogFocusOptions = {
  isOpen: boolean
  /** Also called when the player presses Escape inside the dialog. */
  onClose: () => void
}

type DialogFocusProps<T extends HTMLElement> = {
  ref: RefObject<T | null>
  tabIndex: -1
  onKeyDown: (event: KeyboardEvent<T>) => void
}

/** In the order they opened. The last one is on top. */
const openDialogs: HTMLElement[] = []

/**
 * The keyboard behaviour of a dialog: it takes the focus when it opens, Tab stays inside it, Escape
 * closes it, and the focus returns to the element that had it before.
 *
 * When the control that had the focus leaves the page, the browser leaves the focus on the body.
 * The dialog on top then takes the next Tab or Escape from the document.
 *
 * The props give the element `tabIndex` -1, so the hook can focus it while Tab skips it.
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

  // A layout effect, so that no frame shows the dialog without the focus and no key reaches the
  // page behind.
  useLayoutEffect(() => {
    if (isOpen) {
      previousFocusRef.current = document.activeElement
      ref.current?.focus()
    }
  }, [isOpen])

  // A passive effect: React restores the focus it saw before a commit, which would undo a focus
  // moved by a layout effect cleanup.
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

  // While the focus is on no element, a key reaches the document and not the dialog element, so the
  // dialog on top listens there too.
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
 * Wraps Tab at the last control and Shift+Tab at the first one. Between them the browser moves the
 * focus as usual.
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
