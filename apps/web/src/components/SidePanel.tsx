import { Trans } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { useLeaveGhost } from '../hooks/useLeaveGhost'
import { useDialogFocus } from '../hooks/useDialogFocus'
import { Backdrop } from './Backdrop'
import { UiIcon } from './icons/UiIcon'

type SidePanelProps = {
  /** A closed panel is hidden and renders no children. */
  isOpen: boolean
  label: string
  onClose: () => void
  /** The edge it opens from. On the left it stands beside the menu when the menu is always shown. */
  side?: 'left' | 'right'
  children: ReactNode
}

const sideClassNames = {
  left: {
    backdrop: 'bg-[radial-gradient(ellipse_at_left,rgb(6_10_19/0.55),rgb(6_10_19/0.25))]',
    panel: 'left-0 border-r shadow-[30px_0_60px_-20px_rgb(0_0_0/0.8)] lg:left-72',
    closed: '-translate-x-8',
  },
  right: {
    backdrop: 'bg-[radial-gradient(ellipse_at_right,rgb(6_10_19/0.55),rgb(6_10_19/0.25))]',
    panel: 'right-0 border-l shadow-[-30px_0_60px_-20px_rgb(0_0_0/0.8)]',
    closed: 'translate-x-8',
  },
} as const

/**
 * The details panel of the map and the station pages, the wallet ledger of the shell, and the past
 * trips and the settings of the market: a modal dialog for the keyboard (`useDialogFocus`). The backdrop is hidden from assistive technology,
 * since the Close button does the same. Both cover the window and not only the canvas, so the panel
 * has the full height on a phone in landscape; the shell raises the page above its bars while it is
 * open (`StationLayout`). A closed panel stays in the page, off screen and invisible, so it can slide in. It loses its content at once, so a
 * copy of it slides out.
 */
export function SidePanel({ isOpen, label, onClose, side = 'right', children }: SidePanelProps) {
  const classNames = sideClassNames[side]
  const dialogFocusProps = useDialogFocus<HTMLDivElement>({ isOpen, onClose })

  return (
    <>
      {isOpen ? (
        <Backdrop
          testId="side-panel-backdrop"
          className={`z-20 ${classNames.backdrop}`}
          onClick={onClose}
        />
      ) : null}
      <div
        {...(isOpen
          ? { role: 'dialog', 'aria-modal': true, 'aria-label': label }
          : { 'aria-hidden': true })}
        {...dialogFocusProps}
        data-side-panel={isOpen ? 'open' : 'closed'}
        className={`fixed inset-y-0 z-30 w-[min(92vw,380px)] overflow-y-auto border-slate-300/12 bg-[linear-gradient(180deg,rgb(17_26_44/0.96),rgb(11_18_32/0.97))] px-4 pt-3 pb-4 outline-none backdrop-blur-xl transition duration-300 ease-out-soft ${classNames.panel} ${isOpen ? 'translate-x-0 opacity-100' : `invisible opacity-0 ${classNames.closed}`}`}
        onClick={(event) => event.stopPropagation()}
      >
        {isOpen ? (
          <>
            <button
              type="button"
              onClick={onClose}
              className="absolute top-3 right-4 z-10 flex items-center gap-1.5 rounded-lg border border-slate-300/15 bg-slate-800/50 px-2.5 py-1 text-xs text-slate-200 transition hover:border-slate-300/18 hover:bg-slate-700/70"
            >
              <UiIcon name="close" className="size-3.5" />
              <Trans>Close</Trans>
            </button>
            <SidePanelContent side={side}>{children}</SidePanelContent>
          </>
        ) : null}
      </div>
    </>
  )
}

function panelOf(content: HTMLElement): HTMLElement | null {
  return content.closest<HTMLElement>('[data-side-panel]')
}

function leaveTo(translateX: string) {
  return (ghost: HTMLElement): Animation =>
    ghost.animate(
      { opacity: [1, 0], translate: ['0', translateX] },
      { duration: 220, easing: 'ease-in', fill: 'forwards' },
    )
}

const leaveBySide = { left: leaveTo('-60px'), right: leaveTo('60px') } as const

function SidePanelContent({ side, children }: { side: 'left' | 'right'; children: ReactNode }) {
  // Under the menu, as the panel itself.
  const ref = useLeaveGhost<HTMLDivElement>({
    zIndex: 35,
    leave: leaveBySide[side],
    sourceOf: panelOf,
  })
  return (
    <div ref={ref} className="grid animate-panel-in grid-cols-1 gap-3">
      {children}
    </div>
  )
}

/** The heading that every panel starts with. It leaves room for the Close button on its line. */
export function SidePanelTitle({ children }: { children: ReactNode }) {
  return <h3 className="m-0 flex min-h-7 items-center pr-20 text-lg text-sky-100">{children}</h3>
}
