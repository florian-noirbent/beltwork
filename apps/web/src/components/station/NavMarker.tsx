import { useLayoutEffect, useRef } from 'react'

/** The light beside the open page's entry of the menu. It glides from one entry to the next. */
export function NavMarker() {
  const ref = useRef<HTMLSpanElement>(null)

  // After every render: the entries change with the page and with what the player has unlocked.
  useLayoutEffect(() => {
    const marker = ref.current
    const current = marker?.parentElement?.querySelector<HTMLElement>('[aria-current="page"]')
    if (!marker) {
      return
    }
    // It appears in its place, and glides only from one entry to another.
    marker.style.transitionProperty = marker.style.opacity === '1' ? '' : 'opacity'
    marker.style.opacity = current ? '1' : '0'
    if (current) {
      marker.style.translate = `0 ${current.offsetTop + 6}px`
      marker.style.height = `${current.offsetHeight - 12}px`
    }
  })

  return (
    <span
      ref={ref}
      aria-hidden="true"
      className="absolute top-0 left-0 w-0.5 rounded-full bg-sky-400 opacity-0 shadow-[0_0_10px_rgb(91_224_230/0.8)] transition-[translate,height,opacity] duration-300 ease-out-soft"
    />
  )
}
