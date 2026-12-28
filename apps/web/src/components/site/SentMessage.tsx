import { type ReactNode, useEffect, useRef } from 'react'

/**
 * The confirmation in place of a form that was sent. It takes the focus, since the button that had it
 * is gone, and that brings it into the window of a phone scrolled to the end of the form.
 */
export function SentMessage({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLParagraphElement>(null)

  useEffect(() => ref.current?.focus(), [])

  return (
    <p
      ref={ref}
      role="status"
      tabIndex={-1}
      className="m-0 text-lg leading-relaxed text-slate-100 outline-none"
    >
      {children}
    </p>
  )
}
