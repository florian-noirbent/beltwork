import { useEffect, useRef, useState } from 'react'

export type ElementSize = {
  width: number
  height: number
}

/** In whole pixels, at least 1. `null` before the first measure. */
export function useElementSize<T extends HTMLElement>() {
  const ref = useRef<T | null>(null)
  const [size, setSize] = useState<ElementSize | null>(null)

  useEffect(() => {
    const element = ref.current
    if (!element) {
      return
    }

    const measure = () => {
      const rect = element.getBoundingClientRect()
      const measured = {
        width: Math.max(1, Math.floor(rect.width)),
        height: Math.max(1, Math.floor(rect.height)),
      }
      // Keep the stored object when the size is unchanged, so an observer callback that reports the
      // same size does not re-render the page.
      setSize((previous) =>
        previous && previous.width === measured.width && previous.height === measured.height
          ? previous
          : measured,
      )
    }

    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  return { ref, size }
}
