import type { ReactNode } from 'react'
import { useDialogFocus } from '../hooks/useDialogFocus'
import { UiIcon } from './icons/UiIcon'

type SidePanelProps = {
  /** A closed panel is hidden and renders no children. */
  isOpen: boolean
  label: string
  onClose: () => void
  /**
   * Called before `onClose`. The canvas pages use it to ignore the pointer up that follows, which
   * would otherwise select what lies under the backdrop.
   */
  onBackdropPointerDown?: () => void
  children: ReactNode
}

/**
 * The details panel of the map and the station pages, a modal dialog for the keyboard
 * (`useDialogFocus`). The backdrop is hidden from assistive technology, since the Close button does
 * the same. A closed panel stays in the page, off screen and invisible, so it can slide in.
 */
export function SidePanel({
  isOpen,
  label,
  onClose,
  onBackdropPointerDown,
  children,
}: SidePanelProps) {
  const dialogFocusProps = useDialogFocus<HTMLDivElement>({ isOpen, onClose })

  return (
    <>
      {isOpen ? (
        <div
          aria-hidden="true"
          data-testid="side-panel-backdrop"
          className="absolute inset-0 z-20 animate-fade-in bg-[radial-gradient(ellipse_at_right,rgb(6_10_19/0.55),rgb(6_10_19/0.25))]"
          onPointerDown={(event) => {
            event.preventDefault()
            onBackdropPointerDown?.()
            onClose()
          }}
        />
      ) : null}
      <div
        {...(isOpen
          ? { role: 'dialog', 'aria-modal': true, 'aria-label': label }
          : { 'aria-hidden': true })}
        {...dialogFocusProps}
        className={`absolute inset-y-0 right-0 z-30 w-[min(92vw,380px)] overflow-y-auto border-l border-slate-300/12 bg-[linear-gradient(180deg,rgb(17_26_44/0.96),rgb(11_18_32/0.97))] p-4 shadow-[-30px_0_60px_-20px_rgb(0_0_0/0.8)] outline-none backdrop-blur-xl transition duration-300 ease-out-soft ${isOpen ? 'translate-x-0 opacity-100' : 'invisible translate-x-8 opacity-0'}`}
        onClick={(event) => event.stopPropagation()}
      >
        {isOpen ? (
          <>
            <div className="mb-2 flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="flex items-center gap-1.5 rounded-lg border border-slate-300/15 bg-slate-800/50 px-2.5 py-1 text-xs text-slate-200 transition hover:border-slate-300/18 hover:bg-slate-700/70"
              >
                <UiIcon name="close" className="size-3.5" />
                Close
              </button>
            </div>
            <div className="grid animate-panel-in gap-3">{children}</div>
          </>
        ) : null}
      </div>
    </>
  )
}
