import { useLeaveGhost } from '../hooks/useLeaveGhost'

type BackdropProps = {
  className: string
  onClick: () => void
  testId?: string
}

/** Only fades, so its copy keeps its place. */
function leave(ghost: HTMLElement): Animation {
  return ghost.animate({ opacity: [1, 0] }, { duration: 200, easing: 'ease-out', fill: 'forwards' })
}

/**
 * What a panel or the menu darkens behind it, fading in and out. It is hidden from assistive
 * technology, since the Close button does the same.
 */
export function Backdrop({ className, onClick, testId }: BackdropProps) {
  // Over the top bar, and under every panel that leaves with it.
  const ref = useLeaveGhost<HTMLDivElement>({ zIndex: 29, leave })
  return (
    <div
      ref={ref}
      aria-hidden="true"
      data-testid={testId}
      className={`fixed inset-0 animate-fade-in ${className}`}
      // Not on the pointer down: the click that follows it would land on what lies under.
      onClick={onClick}
    />
  )
}
