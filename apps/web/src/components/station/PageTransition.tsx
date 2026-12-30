import { type ReactNode, useState } from 'react'
import { comesFromAbove } from './navItems'

type PageTransitionProps = {
  /** The first segment of the path. Moves inside one page keep it mounted. */
  page: string
  children: ReactNode
}

/** A new page slides in from where its entry stands in the menu. The first one only fades in. */
export function PageTransition({ page, children }: PageTransitionProps) {
  const [shown, setShown] = useState({ page, animation: 'animate-fade-in' })
  if (shown.page !== page) {
    setShown({
      page,
      animation: comesFromAbove(shown.page, page) ? 'animate-page-up' : 'animate-page-down',
    })
  }
  return (
    // `top-0`: a browser can't animate towards `top: auto`.
    <div
      key={page}
      className={`relative top-0 flex min-h-0 min-w-0 flex-1 flex-col ${shown.animation}`}
    >
      {children}
    </div>
  )
}
