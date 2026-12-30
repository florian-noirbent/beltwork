import { type ReactNode, useEffect, useId, useRef } from 'react'
import { createPortal } from 'react-dom'
import { effectColors, playConfetti, playRing } from '../../features/effects/effectsStage'
import { centerOf } from '../../features/effects/elementEffects'
import { announceMoment, type GameMoment } from '../../features/effects/gameMoments'
import { useDialogFocus } from '../../hooks/useDialogFocus'
import { useLeaveGhost } from '../../hooks/useLeaveGhost'
import { usePopupTurn } from '../popup/usePopupTurn'

type BigMomentProps = {
  /** A short line over the title. */
  eyebrow: string
  title: string
  /** The picture in the middle of the light. */
  picture: ReactNode
  /** For a picture of 18 by 10 rem in place of a square one. */
  isPictureWide?: boolean
  /** Announced when it shows, which may be after a popup. */
  moment: GameMoment
  onClose: () => void
  children: ReactNode
}

/**
 * A moment that takes the whole screen, for the few that a player remembers. It takes its turn with
 * the popups. A click beside its content or Escape closes it.
 */
export function BigMoment(props: BigMomentProps) {
  return usePopupTurn() ? <Scene {...props} /> : null
}

function leave(ghost: HTMLElement): Animation {
  return ghost.animate({ opacity: [1, 0] }, { duration: 260, easing: 'ease-in', fill: 'forwards' })
}

function Scene({
  eyebrow,
  title,
  picture,
  isPictureWide = false,
  moment,
  onClose,
  children,
}: BigMomentProps) {
  const titleId = useId()
  const rootRef = useLeaveGhost<HTMLDivElement>({ zIndex: 60, leave })
  const dialogFocusProps = useDialogFocus<HTMLElement>({ isOpen: true, onClose })
  const pictureRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    announceMoment(moment)
    if (pictureRef.current !== null) {
      const at = centerOf(pictureRef.current)
      playRing(at, { color: effectColors.signal, reach: 260, delayMs: 150 })
      playRing(at, { color: effectColors.brass, reach: 380, delayMs: 320 })
      playConfetti(at, 250)
    }
  }, [moment])

  return createPortal(
    <div
      ref={rootRef}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose()
        }
      }}
      className="fixed inset-0 z-[60] flex animate-fade-in flex-col items-center overflow-x-hidden overflow-y-auto bg-[radial-gradient(circle_at_50%_30%,rgb(18_52_74/0.95),rgb(5_9_18/0.97)_65%)] p-4"
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        {...dialogFocusProps}
        className="my-auto grid w-full max-w-md justify-items-center gap-4 text-center outline-none"
      >
        <div
          ref={pictureRef}
          className={`relative grid place-items-center ${isPictureWide ? 'h-40 w-72' : 'size-28'}`}
        >
          <div aria-hidden="true" className="bw-rays" />
          <div className="relative animate-popup-in">{picture}</div>
        </div>
        <header className="relative grid animate-rise-in gap-1 [animation-delay:160ms]">
          <p className="m-0 text-xs font-medium tracking-[0.24em] text-amber-200 uppercase">
            {eyebrow}
          </p>
          <h2 id={titleId} className="m-0 font-display text-3xl text-slate-50">
            {title}
          </h2>
        </header>
        {children}
      </section>
    </div>,
    document.body,
  )
}
