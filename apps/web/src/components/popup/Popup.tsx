import { type ReactNode, useId } from 'react'
import { createPortal } from 'react-dom'
import { useLeaveGhost } from '../../hooks/useLeaveGhost'
import { useDialogFocus } from '../../hooks/useDialogFocus'
import { UiIcon } from '../icons/UiIcon'
import { stationTitleClassName } from '../styles'
import { usePopupTurn } from './usePopupTurn'

type PopupProps = {
  title: string
  onClose: () => void
  /** `max-w-lg` by default. */
  widthClassName?: string
  /**
   * Names a close button next to the title. A popup that holds a frame needs a control on both sides
   * of it, since Tab leaves the frame without telling the page.
   */
  closeLabel?: string
  children: ReactNode
}

/**
 * A modal dialog of the shell. It is open while it is mounted, and its content mounts only once no
 * other popup is on screen.
 */
export function Popup(props: PopupProps) {
  return usePopupTurn() ? <PopupDialog {...props} /> : null
}

function leave(ghost: HTMLElement): Animation {
  ghost.firstElementChild?.animate(
    { scale: ['1', '0.94'], translate: ['0', '0 10px'] },
    { duration: 170, easing: 'ease-in', fill: 'forwards' },
  )
  return ghost.animate({ opacity: [1, 0] }, { duration: 170, easing: 'ease-in', fill: 'forwards' })
}

function PopupDialog({
  title,
  onClose,
  widthClassName = 'max-w-lg',
  closeLabel,
  children,
}: PopupProps) {
  const titleId = useId()
  const rootRef = useLeaveGhost<HTMLDivElement>({ zIndex: 60, leave })
  const dialogFocusProps = useDialogFocus<HTMLElement>({ isOpen: true, onClose })

  // At the end of the page: the blur of a card would hold a fixed element inside it.
  return createPortal(
    <div
      ref={rootRef}
      className="fixed inset-0 z-[60] flex animate-fade-in items-center justify-center bg-slate-950/70 p-4"
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        {...dialogFocusProps}
        className={`grid max-h-full w-full animate-popup-in gap-3 overflow-y-auto rounded-2xl border border-slate-300/18 bg-slate-900/95 p-5 shadow-2xl outline-none ${widthClassName}`}
      >
        <header className="flex items-start justify-between gap-3">
          <h2 id={titleId} className={`m-0 ${stationTitleClassName}`}>
            {title}
          </h2>
          {closeLabel === undefined ? null : (
            <button
              type="button"
              aria-label={closeLabel}
              onClick={onClose}
              className="cursor-pointer rounded-lg p-1.5 text-slate-300 transition hover:bg-slate-700/60 hover:text-slate-50"
            >
              <UiIcon name="close" />
            </button>
          )}
        </header>
        {children}
      </section>
    </div>,
    document.body,
  )
}
